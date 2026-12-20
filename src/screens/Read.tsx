import { useCallback, useEffect, useMemo, useState } from 'react'
import { play } from '../audio'
import {
  addToStudy,
  coverage,
  defineOnline,
  entriesFor,
  loadArticle,
  loadKnowledge,
  loadLibrary,
  markRead,
  phraseEntry,
  readIds,
  recommended,
  sentenceAt,
  speak,
  stateOf,
  translateOnline,
  type Article,
  type ArticleMeta,
  type Knowledge,
  type OnlineEntry,
  type Paragraph,
  type Tok,
} from '../reader'
import { addExtraWord, isPhrase, POS_AZ, type Word, type WordBase } from '../words'

const LEVEL_FILTERS = ['all', 'A2', 'B1', 'B2', 'C1'] as const
const TOPIC_AZ = { it: '💻 IT', daily: '☕ Gündəlik' } as const

export default function Read({ words }: { words: WordBase }) {
  const [library, setLibrary] = useState<ArticleMeta[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kn, setKn] = useState<Knowledge | null>(null)
  const [read, setRead] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState<string | null>(null)

  const refresh = useCallback(() => {
    loadKnowledge().then(setKn)
    readIds().then(setRead)
  }, [])

  useEffect(() => {
    loadLibrary()
      .then(setLibrary)
      .catch((e) => setError(String(e)))
    refresh()
  }, [refresh])

  if (error) return <div className="center">Xəta: {error}</div>
  if (!library || !kn) return <div className="center muted">Yüklənir…</div>

  if (open) {
    return (
      <Reader
        id={open}
        words={words}
        kn={kn}
        onKnowledgeChange={refresh}
        onClose={() => {
          setOpen(null)
          refresh()
        }}
      />
    )
  }
  return <Library library={library} kn={kn} read={read} onOpen={setOpen} />
}

// ---------- library ----------

function Library({
  library,
  kn,
  read,
  onOpen,
}: {
  library: ArticleMeta[]
  kn: Knowledge
  read: Set<string>
  onOpen: (id: string) => void
}) {
  const [level, setLevel] = useState<(typeof LEVEL_FILTERS)[number]>('all')
  const [topic, setTopic] = useState<'all' | 'it' | 'daily'>('all')
  const picks = useMemo(() => recommended(library, kn, read), [library, kn, read])

  const shown = library.filter((a) => (level === 'all' || a.level === level) && (topic === 'all' || a.topic === topic))
  const sorted = [...shown].sort((a, b) => Number(picks.has(b.id)) - Number(picks.has(a.id)))

  return (
    <div className="stack">
      <h1>Oxu</h1>
      <p className="muted small">
        Ən faydalı mətn sözlərinin təxminən 95%-ni bildiyin mətndir: onda yeni sözləri kontekstdən başa düşürsən. ⭐ —
        sənə indi ən uyğun olanlar.
      </p>
      <div className="filter-row wrap">
        {LEVEL_FILTERS.map((l) => (
          <button key={l} className={level === l ? 'active' : ''} onClick={() => setLevel(l)}>
            {l === 'all' ? 'Hamısı' : l}
          </button>
        ))}
      </div>
      <div className="filter-row">
        {(
          [
            ['all', 'Hamısı'],
            ['it', TOPIC_AZ.it],
            ['daily', TOPIC_AZ.daily],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={topic === k ? 'active' : ''} onClick={() => setTopic(k)}>
            {label}
          </button>
        ))}
      </div>
      {sorted.map((a) => {
        const c = coverage(a, kn)
        return (
          <button key={a.id} className={`card article-card ${picks.has(a.id) ? 'pick' : ''}`} onClick={() => onOpen(a.id)}>
            <div className="article-card-head">
              <span className="level-badge">{a.level}</span>
              <span className="muted small">
                {TOPIC_AZ[a.topic]} · {a.minutes} dəq
              </span>
              {picks.has(a.id) && <span className="pick-badge">⭐ Sənə uyğun</span>}
              {read.has(a.id) && <span className="read-badge">✓ oxunub</span>}
            </div>
            <div className="article-title">{a.title}</div>
            <div className="muted small">{a.title_az}</div>
            <div className="coverage">
              <div className="bar">
                <div className="bar-learned" style={{ width: `${Math.round(c.known * 100)}%` }} />
              </div>
              <span className="small">
                Sözlərin <b>{Math.floor(c.known * 100)}%</b>-ni bilirsən · {c.newWords} yeni söz
              </span>
            </div>
          </button>
        )
      })}
      {sorted.length === 0 && <div className="muted center">Bu filtrə uyğun məqalə yoxdur.</div>}
    </div>
  )
}

// ---------- reader ----------

interface Selection {
  tok: Tok
  paragraph: Paragraph
  index: number
}

function Reader({
  id,
  words,
  kn,
  onKnowledgeChange,
  onClose,
}: {
  id: string
  words: WordBase
  kn: Knowledge
  onKnowledgeChange: () => void
  onClose: () => void
}) {
  const [article, setArticle] = useState<Article | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [colors, setColors] = useState(true)
  const [done, setDone] = useState(false)

  useEffect(() => {
    loadArticle(id)
      .then(setArticle)
      .catch((e) => setError(String(e)))
    window.scrollTo(0, 0)
  }, [id])

  if (error) return <div className="center">Xəta: {error}</div>
  if (!article) return <div className="center muted">Yüklənir…</div>

  const tokClass = (tok: Tok) => {
    if (tok.n) return 'w w-name'
    const classes = ['w']
    if (colors) {
      const st = stateOf(tok, kn)
      if (st === 'learning') classes.push('w-learning')
      else if (st === 'new') classes.push(tok.i?.length ? 'w-new' : 'w-rare')
      if (tok.p?.length) classes.push('w-phrase')
    }
    if (selected?.tok === tok) classes.push('w-selected')
    return classes.join(' ')
  }

  return (
    <div className="reader">
      <div className="reader-top">
        <button className="link" onClick={onClose}>
          ‹ Kitabxana
        </button>
        <label className="small muted toggle">
          <input type="checkbox" checked={colors} onChange={(e) => setColors(e.target.checked)} /> rənglər
        </label>
      </div>
      <header>
        <div className="muted small">
          {article.level} · {TOPIC_AZ[article.topic]} · {article.words} söz · {article.minutes} dəq
        </div>
        <h1 className="article-h1">{article.title}</h1>
        <div className="muted">{article.title_az}</div>
      </header>
      {colors && (
        <div className="legend small muted">
          <span className="w w-new">yeni</span> <span className="w w-learning">öyrənirsən</span>{' '}
          <span className="w w-phrase">ifadə</span> · sözə toxun
        </div>
      )}
      <div className="article-body">
        {article.paragraphs.map((p, pi) => (
          <p key={pi}>
            {p.map((x, i) =>
              typeof x === 'string' ? (
                x
              ) : (
                <span key={i} className={tokClass(x)} onClick={() => setSelected({ tok: x, paragraph: p, index: i })}>
                  {x.t}
                </span>
              ),
            )}
          </p>
        ))}
      </div>
      <div className="muted small">Mənbə: {article.source}</div>
      {done ? (
        <div className="card notice">✓ Əla! Yeni sözləri "Öyrən" bölməsində təkrarlayacaqsan.</div>
      ) : (
        <button
          className="primary wide"
          onClick={async () => {
            await markRead(article.id)
            setDone(true)
          }}
        >
          ✓ Oxudum
        </button>
      )}

      {selected && (
        <WordSheet
          sel={selected}
          article={article}
          words={words}
          kn={kn}
          onAdded={onKnowledgeChange}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

// ---------- word popup ----------

function WordSheet({
  sel,
  article,
  words,
  kn,
  onAdded,
  onClose,
}: {
  sel: Selection
  article: Article
  words: WordBase
  kn: Knowledge
  onAdded: () => void
  onClose: () => void
}) {
  const { tok } = sel
  const [entries, setEntries] = useState<Word[] | null>(null)
  const [phrases, setPhrases] = useState<Word[]>([])
  const sentence = useMemo(() => sentenceAt(sel.paragraph, sel.index), [sel])

  useEffect(() => {
    let live = true
    setEntries(null)
    const keys = tok.k ?? []
    Promise.all(keys.map(entriesFor)).then((lists) => live && setEntries(lists.flat()))
    Promise.all((tok.p ?? []).map(phraseEntry)).then((ps) => live && setPhrases(ps.filter((x): x is Word => !!x)))
    return () => {
      live = false
    }
  }, [tok])

  const headword = tok.k?.[0] ?? tok.t.toLowerCase()
  const glossary = (tok.gt ?? []).filter((g) => article.glossary[g])

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="word-row">
          <div>
            <h2 className="sheet-word">{tok.t}</h2>
            {headword !== tok.t.toLowerCase() && <div className="muted small">lüğət forması: {headword}</div>}
          </div>
          <button className="speak" aria-label="Dinlə" onClick={() => speak(tok.t)}>
            🔊
          </button>
        </div>

        {tok.n && <div className="muted small">Xüsusi ad (şəxs, şirkət, proqram və s.).</div>}

        {glossary.map((g) => (
          <div key={g} className="note">
            📘 <b>{g}</b> — {article.glossary[g]}
          </div>
        ))}

        {phrases.map((w) => (
          <EntryCard key={w.id} w={w} words={words} kn={kn} onAdded={onAdded} />
        ))}

        {entries === null ? (
          <div className="muted small">Axtarılır…</div>
        ) : entries.length > 0 ? (
          entries.map((w) => <EntryCard key={w.id} w={w} words={words} kn={kn} onAdded={onAdded} />)
        ) : (
          !tok.n && <OnlineLookup word={headword} level={tok.l} />
        )}

        <SentenceTranslation sentence={sentence} />
      </div>
    </div>
  )
}

function EntryCard({ w, words, kn, onAdded }: { w: Word; words: WordBase; kn: Knowledge; onAdded: () => void }) {
  const [added, setAdded] = useState(false)
  const st = stateOf({ i: [w.id] }, kn)
  const queued = kn.queued.has(w.id) || added
  const inProgress = kn.progress.has(w.id)

  return (
    <div className="entry">
      <div className="word-row">
        <div>
          <b>{w.word}</b> <span className="ipa small">{w.ipa}</span>
          <div className="muted small">
            {w.level} · {POS_AZ[w.pos] ?? w.pos}
          </div>
        </div>
        <button className="speak" aria-label="Sözü dinlə" onClick={() => (w.audio ? play(w.audio) : speak(w.word))}>
          🔊
        </button>
      </div>
      <div className="az">{w.az}</div>
      <div className="example-row">
        <p className="example">{w.example}</p>
        <button
          className="speak"
          aria-label="Cümləni dinlə"
          onClick={() => (w.audio_example ? play(w.audio_example) : speak(w.example))}
        >
          🔊
        </button>
      </div>
      <p className="example-az">{w.example_az}</p>
      {w.usage && <div className="note usage">💬 {w.usage}</div>}
      {w.note && <div className="note">💡 {w.note}</div>}
      {st === 'known' ? (
        <div className="status st-learned">bilirsən ✓</div>
      ) : inProgress ? (
        <div className="status st-learning">öyrənirsən</div>
      ) : queued ? (
        <div className="status st-learning">öyrənmə siyahısında ✓</div>
      ) : (
        <button
          className="primary"
          onClick={async () => {
            await addToStudy(w)
            addExtraWord(words, w)
            setAdded(true)
            onAdded()
          }}
        >
          ➕ {isPhrase(w) ? 'İfadəni' : 'Sözü'} öyrənməyə əlavə et
        </button>
      )}
    </div>
  )
}

function OnlineLookup({ word, level }: { word: string; level?: string }) {
  const [entry, setEntry] = useState<OnlineEntry | null | undefined>(undefined)
  const [az, setAz] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setEntry(undefined)
    setAz(null)
    setFailed(false)
    defineOnline(word)
      .then((e) => live && setEntry(e))
      .catch(() => live && setFailed(true))
    translateOnline(word)
      .then((t) => live && setAz(t))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [word])

  return (
    <div className="entry">
      <div className="muted small">
        Bu söz bazanda yoxdur{level ? ` (${level})` : ''} — internetdən:
      </div>
      {az && (
        <div>
          <span className="az">{az}</span> <span className="muted small">· maşın tərcüməsi</span>
        </div>
      )}
      {failed && <div className="muted small">İnternet yoxdur və ya lüğət cavab vermədi. Sonra yenidən yoxla.</div>}
      {entry === undefined && !failed && <div className="muted small">Axtarılır…</div>}
      {entry === null && <div className="muted small">İngilis lüğətində tapılmadı.</div>}
      {entry && (
        <>
          {entry.phonetic && <div className="ipa small">{entry.phonetic}</div>}
          <ol className="definitions">
            {entry.definitions.map((d, i) => (
              <li key={i}>
                <span className="muted small">{d.pos}</span> {d.definition}
                {d.example && <div className="example small">“{d.example}”</div>}
              </li>
            ))}
          </ol>
          <div className="muted small">Mənbə: Wiktionary (dictionaryapi.dev)</div>
        </>
      )}
    </div>
  )
}

function SentenceTranslation({ sentence }: { sentence: string }) {
  const [az, setAz] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  useEffect(() => {
    setAz(null)
    setState('idle')
  }, [sentence])

  return (
    <div className="entry">
      <div className="example-row">
        <p className="small">{sentence}</p>
        <button className="speak" aria-label="Cümləni dinlə" onClick={() => speak(sentence)}>
          🔊
        </button>
      </div>
      {az ? (
        <p className="example-az">
          {az} <span className="muted small">· maşın tərcüməsi</span>
        </p>
      ) : (
        <button
          disabled={state === 'loading'}
          onClick={() => {
            setState('loading')
            translateOnline(sentence)
              .then(setAz)
              .catch(() => setState('failed'))
          }}
        >
          {state === 'loading' ? 'Tərcümə olunur…' : state === 'failed' ? 'Alınmadı — yenidən cəhd et' : '🌐 Cümləni tərcümə et'}
        </button>
      )}
    </div>
  )
}
