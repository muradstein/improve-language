"""Build the reading library ("Oxu") and the tap-to-look-up dictionary.

Input:  data/articles/*.md          (articles: front matter + paragraphs)
        data/content/<level>.json   (word base, all levels, built or not)
        data/phrases/<level>.json   (collocations and expressions)
        data/sources/*.csv          (CEFR-J / Octanove level lists)
Output: public/articles/index.json  (library: metadata + vocabulary of each article)
        public/articles/<id>.json   (one article, tokenized)
        public/dict/<letter>.json   (headword -> word base entries, for the tap popup)
        public/dict/phrases.json    (phrase id -> phrase entry)
        build/articles-report.txt   (level check of every article)

Usage:  python3 scripts/build_articles.py

Article file (data/articles/b1-my-article.md):
    ---
    title: Working From Home
    title_az: Evdən işləmək
    level: B1
    topic: daily            (daily | it)
    summary_az: Bir cümləlik təsvir.
    names: Linux, Python      (optional: words that are names even at the start of a sentence)
    glossary:
      laptop: noutbuk
    ---
    First paragraph...

    Second paragraph...

Every word is matched to its dictionary form (running -> run, children -> child) and
looked up in the word base and in the CEFR lists. The report lists words above the
article's level, so an A2 text can be checked to really be A2.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_level import ROOT, headword_ipa, load_levels, make_id  # noqa: E402
from ipa_us import CmuIpa  # noqa: E402
from phrases import phrase_id  # noqa: E402

ARTICLES = ROOT / "data" / "articles"
OUT_ARTICLES = ROOT / "public" / "articles"
OUT_DICT = ROOT / "public" / "dict"
AUDIO = ROOT / "public" / "audio"
ORDER = ["A1", "A2", "B1", "B2", "C1", "C2"]
TOPICS = ("daily", "it")
WORDS_PER_MINUTE = {"A2": 90, "B1": 110, "B2": 130, "C1": 150}

# ---------------------------------------------------------------- lemmatizer

IRREGULAR = {}
for line in """
be: am is are was were been being 's 're 'm
have: has had having 've 'd
do: does did done doing
go: goes went gone going
say: says said
make: made
get: got gotten
know: knew known
think: thought
take: took taken
see: saw seen
come: came
give: gave given
find: found
tell: told
become: became
leave: left
feel: felt
bring: brought
begin: began begun
keep: kept
hold: held
write: wrote written
stand: stood
hear: heard
let: lets
mean: meant
meet: met
run: ran
pay: paid
sit: sat
speak: spoke spoken
lie: lay lain
lead: led
read: reads
grow: grew grown
lose: lost
fall: fell fallen
send: sent
build: built
understand: understood
draw: drew drawn
break: broke broken
spend: spent
cut: cuts
rise: rose risen
drive: drove driven
buy: bought
wear: wore worn
choose: chose chosen
seek: sought
throw: threw thrown
catch: caught
deal: dealt
win: won
forget: forgot forgotten
sell: sold
fight: fought
teach: taught
eat: ate eaten
sleep: slept
drink: drank drunk
sing: sang sung
swim: swam swum
fly: flew flown
ride: rode ridden
steal: stole stolen
hide: hid hidden
shake: shook shaken
wake: woke woken
bite: bit bitten
blow: blew blown
feed: fed
hang: hung
shoot: shot
shine: shone
light: lit
dig: dug
stick: stuck
strike: struck
swing: swung
tear: tore torn
bear: bore borne
freeze: froze frozen
forgive: forgave forgiven
mistake: mistook mistaken
undertake: undertook undertaken
overcome: overcame
withdraw: withdrew withdrawn
arise: arose arisen
bind: bound
burn: burnt
dream: dreamt
learn: learnt
lend: lent
bend: bent
flee: fled
slide: slid
spin: spun
spread: spreads
upset: upsets
fit: fits
quit: quits
set: sets
put: puts
hit: hits
shut: shuts
cost: costs
hurt: hurts
child: children
man: men
woman: women
person: persons
foot: feet
tooth: teeth
mouse: mice
life: lives
knife: knives
wife: wives
leaf: leaves
half: halves
shelf: shelves
thief: thieves
analysis: analyses
crisis: crises
phenomenon: phenomena
criterion: criteria
good: better best
well: better best
bad: worse worst
far: further furthest farther farthest
""".strip().splitlines():
    lemma, forms = line.split(":")
    for form in forms.split():
        IRREGULAR.setdefault(form, []).append(lemma)

VOWEL = set("aeiou")


def suffix_candidates(w):
    """Possible dictionary forms of an inflected word, most likely first."""
    out = []
    if w.endswith("ies") and len(w) > 4:
        out.append(w[:-3] + "y")
    if w.endswith("ves") and len(w) > 4:
        out += [w[:-3] + "f", w[:-3] + "fe"]
    if w.endswith("es") and len(w) > 3:
        out.append(w[:-2])
    if w.endswith("s") and not w.endswith("ss") and len(w) > 2:
        out.append(w[:-1])
    if w.endswith("ied") and len(w) > 4:
        out.append(w[:-3] + "y")
    if w.endswith("ed") and len(w) > 3:
        stem = w[:-2]
        if len(stem) > 2 and stem[-1] == stem[-2] and stem[-1] not in VOWEL:
            out.append(stem[:-1])  # stopped -> stop
        out += [w[:-1], stem]  # used -> use, worked -> work
    if w.endswith("ing") and len(w) > 4:
        stem = w[:-3]
        if stem.endswith("y"):
            out.append(stem[:-1] + "ie")  # lying -> lie
        if len(stem) > 2 and stem[-1] == stem[-2] and stem[-1] not in VOWEL:
            out.append(stem[:-1])  # running -> run
        out += [stem, stem + "e"]  # making -> make
    for suf in ("est", "er"):
        if w.endswith("i" + suf) and len(w) > len(suf) + 2:
            out.append(w[: -len(suf) - 1] + "y")  # happier -> happy
        if w.endswith(suf) and len(w) > len(suf) + 2:
            stem = w[: -len(suf)]
            if len(stem) > 2 and stem[-1] == stem[-2] and stem[-1] not in VOWEL:
                out.append(stem[:-1])  # bigger -> big
            out += [stem, stem + "e"]  # nicer -> nice
    if w.endswith("ily") and len(w) > 4:
        out.append(w[:-3] + "y")  # happily -> happy
    if w.endswith("ly") and len(w) > 4:
        out.append(w[:-2])
    return out


CLITICS = {"n't": "not", "'s": None, "'re": "be", "'m": "be", "'ll": "will", "'ve": "have", "'d": None}
SPECIAL_CONTRACTIONS = {"can't": ["can", "not"], "won't": ["will", "not"], "shan't": ["shall", "not"]}


class Lexicon:
    def __init__(self):
        self.cmu = CmuIpa()
        self.levels = {}  # headword -> lowest CEFR level of any part of speech
        self.verbs, self.nouns, self.adjectives = set(), set(), set()
        for (word, pos), (cefr, _src) in load_levels().items():
            if "verb" in pos and pos != "adverb":
                self.verbs.add(word)
            if pos == "noun":
                self.nouns.add(word)
            if pos in ("adjective", "adverb"):
                self.adjectives.add(word)
            if word not in self.levels or ORDER.index(cefr) < ORDER.index(self.levels[word]):
                self.levels[word] = cefr
        self.base = {}  # headword -> [content entries]
        for f in sorted((ROOT / "data" / "content").glob("*.json")):
            level = f.stem.upper()
            for item in json.loads(f.read_text(encoding="utf-8")):
                self.base.setdefault(item["word"].lower(), []).append({**item, "_level": level})
                if item["pos"] == "verb":
                    self.verbs.add(item["word"].lower())
                if item["pos"] == "noun":
                    self.nouns.add(item["word"].lower())
                if item["pos"] in ("adjective", "adverb"):
                    self.adjectives.add(item["word"].lower())

    def known_form(self, w):
        return w in self.base or w in self.levels

    def keys(self, word):
        """Dictionary headwords for one word of running text: 'children' -> ['child']."""
        w = word.lower().replace("’", "'")
        if w in SPECIAL_CONTRACTIONS:
            return SPECIAL_CONTRACTIONS[w]
        for clitic, extra in CLITICS.items():
            if w.endswith(clitic) and len(w) > len(clitic):
                head = self.keys(w[: -len(clitic)])
                return head + ([extra] if extra and extra not in head else [])
        keys = []
        if self.known_form(w):
            keys.append(w)
        irregular = [x for x in IRREGULAR.get(w, []) if self.known_form(x)]
        keys += [x for x in irregular if x not in keys]
        # Participles and -ing forms also point at their verb (used -> use, building -> build);
        # plurals and comparatives only when the form itself is not a headword (news, computer).
        if not keys or w.endswith(("ed", "ing")):
            cands = [c for c in suffix_candidates(w) if c != w and self.known_form(c) and c not in keys]
            if w.endswith(("er", "est")):
                # bigger -> big, but pointer is not 'point': only adjectives and adverbs compare.
                cands = [c for c in cands if c in self.adjectives]
            if w.endswith(("ed", "ing")):
                # worked/working come from a verb: prefer one (using -> use, not the pronoun 'us').
                cands.sort(key=lambda c: c not in self.verbs)
            keys += cands[:1]
        elif w.endswith("s"):
            # 'times' is also a headword (3 times 4) but usually the plural of 'time'; 'news' is not 'new'.
            cands = [c for c in suffix_candidates(w) if c in self.nouns or c in self.verbs]
            keys += [c for c in cands[:1] if c not in keys]
        return keys

    def level(self, keys):
        found = [self.levels[k] for k in keys if k in self.levels]
        found += [e["_level"] for k in keys for e in self.base.get(k, [])]
        return min(found, key=ORDER.index) if found else None

    def ids(self, keys):
        return [make_id(e["word"], e["pos"]) for k in keys for e in self.base.get(k, [])]


# ---------------------------------------------------------------- articles

WORD_RE = re.compile(r"(?<!\d)[^\W\d_]+(?:[-'’][^\W\d_]+)*")


def parse_article(path):
    text = path.read_text(encoding="utf-8")
    m = re.match(r"---\n(.*?)\n---\n(.*)", text, re.S)
    if not m:
        raise SystemExit(f"{path.name}: missing front matter")
    meta, glossary, in_glossary = {}, {}, False
    for line in m.group(1).splitlines():
        if not line.strip():
            continue
        if in_glossary and line.startswith(("  ", "\t")):
            term, _, az = line.strip().partition(":")
            glossary[term.strip().lower()] = az.strip()
            continue
        in_glossary = False
        key, _, value = line.partition(":")
        if key.strip() == "glossary":
            in_glossary = True
        else:
            meta[key.strip()] = value.strip()
    paragraphs = [" ".join(p.split()) for p in re.split(r"\n\s*\n", m.group(2).strip()) if p.strip()]
    return meta, glossary, paragraphs


def article_names(meta):
    """'Ward Cunningham, C' -> {'Ward', 'Cunningham', 'C'}: single words, matched as typed."""
    return {w for n in meta.get("names", "").split(",") for w in n.split()}


def phrase_patterns(lex):
    """Phrases as sequences of headword sets, for matching in running text."""
    possessives = {"my", "your", "his", "her", "its", "our", "their"}
    patterns = []
    for f in sorted((ROOT / "data" / "phrases").glob("*.json")):
        for item in json.loads(f.read_text(encoding="utf-8")):
            text = re.split(r"\.\.\.|…", item["phrase"])[0]
            tokens = WORD_RE.findall(text)
            if len(tokens) < 2:
                continue
            seq = []
            for t in tokens:
                low = t.lower()
                if low in ("someone", "somebody", "something", "sb", "sth"):
                    seq.append(None)  # any one word
                elif low in ("one's", "one’s", "your"):
                    seq.append(possessives)
                elif low in ("a", "an"):
                    seq.append({"a", "an"})
                else:
                    seq.append(set(lex.keys(t)) | {low})
            patterns.append((phrase_id(item), seq))
    return patterns


def match_sequences(words, patterns, field):
    """Marks runs of consecutive word tokens that fit a pattern; returns the ids that matched."""
    found = []
    for pid, seq in patterns:
        for i in range(len(words) - len(seq) + 1):
            ok = True
            for j, want in enumerate(seq):
                tok = words[i + j]
                low = tok["t"].lower()
                have = set(tok.get("k", [])) | {low, re.sub(r"(es|s)$", "", low), low[:-1]}
                if want is not None and not (have & want):
                    ok = False
                    break
            if ok:
                for j in range(len(seq)):
                    ids = words[i + j].setdefault(field, [])
                    if pid not in ids:
                        ids.append(pid)
                found.append(pid)
    return found


def glossary_patterns(lex, glossary):
    """Glossary terms as patterns: 'buffer overflow' also matches 'buffer overflows'."""
    out = []
    for term in glossary:
        parts = WORD_RE.findall(term)
        if parts:
            out.append((term, [set(lex.keys(t)) | {t.lower()} for t in parts]))
    return out


def tokenize(paragraph, lex, glossary, names, patterns, report):
    """Paragraph -> list of plain strings (spaces, punctuation) and word tokens."""
    out, pos, words = [], 0, []
    for m in WORD_RE.finditer(paragraph):
        if m.start() > pos:
            out.append(paragraph[pos:m.start()])
        surface = m.group(0)
        before = paragraph[:m.start()].rstrip()
        sentence_start = not before or before[-1] in ".!?:\"“"
        tok = word_token(surface, sentence_start, lex, names)
        words.append(tok)
        out.append(tok)
        pos = m.end()
    if pos < len(paragraph):
        out.append(paragraph[pos:])

    # Glossary terms ("gt", longest first wins in the popup) and phrases ("p").
    terms = sorted(glossary_patterns(lex, glossary), key=lambda x: -len(x[1]))
    match_sequences([w for w in words if not w.get("n")], terms, "gt")
    report["phrases"] += match_sequences(words, patterns, "p")
    for tok in words:
        if tok.get("n"):
            report["names"][tok["t"]] += 1
        else:
            report["tokens"].append(tok)
    return out


def word_token(surface, sentence_start, lex, names):
    low = surface.lower()
    tok = {"t": surface}
    bare = re.sub(r"['’]s$", "", surface)
    if surface in names or bare in names:
        tok["n"] = 1
        return tok
    keys = lex.keys(surface)
    if not keys and "-" in surface:
        keys = [k for part in surface.split("-") for k in lex.keys(part)]
    # Names and acronyms (Anna, Python, API) are not counted as vocabulary: a capitalized word
    # in mid-sentence, or an unknown capitalized word at the start, that is not in the word base.
    capitalized = surface[0].isupper() and low != "i"
    acronym = len(surface) > 1 and surface.isupper()
    english_word = bool(keys) or bool(lex.cmu.variants(low))
    if capitalized and not lex.base.get(low) and (acronym or not sentence_start or not english_word):
        tok["n"] = 1
        if keys:
            tok["k"] = keys
        return tok
    if keys:
        tok["k"] = keys
        level = lex.level(keys)
        if level:
            tok["l"] = level
        ids = lex.ids(keys)
        if ids:
            tok["i"] = ids
    return tok


def build_article(path, lex, patterns):
    meta, glossary, paragraphs = parse_article(path)
    aid = path.stem
    level = meta.get("level", "").upper()
    problems = []
    if level not in WORDS_PER_MINUTE:
        problems.append(f"level must be one of {list(WORDS_PER_MINUTE)}")
    if meta.get("topic") not in TOPICS:
        problems.append(f"topic must be one of {TOPICS}")
    for key in ("title", "title_az", "summary_az"):
        if not meta.get(key):
            problems.append(f"missing {key}")

    report = {"tokens": [], "names": Counter(), "phrases": []}
    body = [tokenize(p, lex, glossary, article_names(meta), patterns, report) for p in paragraphs]
    tokens = report["tokens"]

    # Vocabulary of the article for the library: headword set -> count, level, ids.
    vocab = {}
    for t in tokens:
        key = "|".join(t.get("k") or [t["t"].lower()])
        v = vocab.setdefault(key, {"k": key, "c": 0})
        v["c"] += 1
        if t.get("l"):
            v["l"] = t["l"]
        if t.get("i"):
            v["i"] = t["i"]
        if t.get("gt"):
            v["g"] = 1

    by_level = Counter(t.get("l") or "?" for t in tokens)
    above = Counter()
    unlisted = Counter()
    for t in tokens:
        lv = t.get("l")
        if t.get("gt"):
            continue
        if lv is None:
            unlisted[t["t"].lower()] += 1
        elif level in ORDER and ORDER.index(lv) > ORDER.index(level):
            above[f"{t['t'].lower()} ({lv})"] += 1
    n = max(1, len(tokens))
    above_share = sum(above.values()) / n
    if level in ORDER and above_share > 0.04:
        problems.append(f"{above_share:.1%} of words are above {level} (aim for at most 4%)")

    article = {
        "id": aid, "title": meta.get("title", aid), "title_az": meta.get("title_az", ""),
        "level": level, "topic": meta.get("topic"), "summary_az": meta.get("summary_az", ""),
        "source": meta.get("source", "Improve üçün yazılıb"), "words": len(tokens),
        "minutes": max(1, round(len(tokens) / WORDS_PER_MINUTE.get(level, 120))),
        "glossary": glossary, "paragraphs": body,
    }
    index_entry = {k: v for k, v in article.items() if k not in ("paragraphs", "glossary")}
    index_entry["vocab"] = list(vocab.values())

    lines = [f"== {aid}  [{level} · {meta.get('topic')}]  {len(tokens)} words, {len(set(report['phrases']))} phrases"]
    lines.append("   levels: " + ", ".join(f"{lv} {by_level[lv] / n:.0%}" for lv in ORDER + ["?"] if by_level[lv]))
    lines.append(f"   above {level}: {above_share:.1%}  " + ", ".join(f"{w}×{c}" for w, c in above.most_common(25)))
    if unlisted:
        lines.append("   not in any list: " + ", ".join(f"{w}×{c}" for w, c in unlisted.most_common(25)))
    if report["names"]:
        lines.append("   names: " + ", ".join(report["names"]))
    lines += [f"   PROBLEM: {p}" for p in problems]
    return article, index_entry, lines, problems


# ---------------------------------------------------------------- dictionary

def build_dictionary(lex):
    cmu = lex.cmu
    letters = {}
    for headword, entries in lex.base.items():
        out = []
        for item in entries:
            wid = make_id(item["word"], item["pos"])
            ipa = item.get("ipa") or headword_ipa(cmu, item["word"])[0]
            overrides = dict(item.get("ipa_words", {}))
            if ipa and " " not in item["word"]:
                overrides.setdefault(item["word"].lower(), ipa.strip("/"))
            entry = {
                "id": wid, "word": item["word"], "pos": item["pos"], "level": item["_level"],
                "ipa": ipa, "az": item["az"], "example": item["example"],
                "example_ipa": item.get("example_ipa") or cmu.sentence(item["example"], overrides)[0],
                "example_az": item["example_az"],
            }
            if item.get("note"):
                entry["note"] = item["note"]
            if (AUDIO / f"{wid}.mp3").exists():
                entry["audio"] = f"audio/{wid}.mp3"
            if (AUDIO / f"{wid}-ex.mp3").exists():
                entry["audio_example"] = f"audio/{wid}-ex.mp3"
            out.append(entry)
        letter = headword[0] if headword[0].isalpha() else "_"
        letters.setdefault(letter, {})[headword] = out

    phrases = {}
    for f in sorted((ROOT / "data" / "phrases").glob("*.json")):
        level = f.stem.upper()
        for item in json.loads(f.read_text(encoding="utf-8")):
            pid = phrase_id(item)
            entry = {
                "id": pid, "word": item["phrase"], "pos": item["type"], "level": level, "ipa": None,
                "az": item["az"], "example": item["example"], "example_ipa": "", "example_az": item["example_az"],
            }
            for optional in ("usage", "note", "words"):
                if item.get(optional):
                    entry[optional] = item[optional]
            if (AUDIO / f"{pid}.mp3").exists():
                entry["audio"] = f"audio/{pid}.mp3"
            if (AUDIO / f"{pid}-ex.mp3").exists():
                entry["audio_example"] = f"audio/{pid}-ex.mp3"
            phrases[pid] = entry

    OUT_DICT.mkdir(parents=True, exist_ok=True)
    for old in OUT_DICT.glob("*.json"):
        old.unlink()
    for letter, entries in letters.items():
        (OUT_DICT / f"{letter}.json").write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")),
                                                 encoding="utf-8")
    (OUT_DICT / "phrases.json").write_text(json.dumps(phrases, ensure_ascii=False, separators=(",", ":")),
                                           encoding="utf-8")
    return sum(len(v) for v in lex.base.values()), len(phrases)


def main():
    lex = Lexicon()
    patterns = phrase_patterns(lex)
    words, phrases = build_dictionary(lex)
    print(f"dictionary: {words} words, {phrases} phrases -> public/dict/")

    OUT_ARTICLES.mkdir(parents=True, exist_ok=True)
    for old in OUT_ARTICLES.glob("*.json"):
        old.unlink()
    index, report, failed = [], [], 0
    for path in sorted(ARTICLES.glob("*.md")):
        article, entry, lines, problems = build_article(path, lex, patterns)
        (OUT_ARTICLES / f"{article['id']}.json").write_text(
            json.dumps(article, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        index.append(entry)
        report += lines + [""]
        failed += bool(problems)
        print("\n".join(lines))
    index.sort(key=lambda a: (ORDER.index(a["level"]) if a["level"] in ORDER else 9, a["id"]))
    (OUT_ARTICLES / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")),
                                             encoding="utf-8")
    out = ROOT / "build" / "articles-report.txt"
    out.parent.mkdir(exist_ok=True)
    out.write_text("\n".join(report), encoding="utf-8")
    print(f"\n{len(index)} articles -> public/articles/, {failed} with problems, report -> build/articles-report.txt")


if __name__ == "__main__":
    main()
