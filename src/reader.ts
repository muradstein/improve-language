import { db, type Progress } from './db'
import type { Word } from './words'

// ---------- data built by scripts/build_articles.py ----------

/** One word of an article: text, headwords, CEFR level, word base ids, phrases, glossary terms. */
export interface Tok {
  t: string
  k?: string[] // headwords: "children" -> ["child"]
  l?: string // lowest CEFR level of the headwords
  i?: string[] // word base ids of the headwords
  p?: string[] // phrase ids this word is part of
  gt?: string[] // glossary terms this word is part of
  n?: 1 // name or acronym: not counted as vocabulary
}

/** A paragraph: plain strings (spaces, punctuation) and words. */
export type Paragraph = (string | Tok)[]

/** One distinct vocabulary item of an article, for the library's coverage numbers. */
export interface VocabItem {
  k: string // headwords joined with "|"
  c: number // how often it occurs
  l?: string
  i?: string[]
  g?: 1
}

export interface ArticleMeta {
  id: string
  title: string
  title_az: string
  level: string
  topic: 'daily' | 'it'
  summary_az: string
  source: string
  words: number
  minutes: number
  vocab: VocabItem[]
}

export interface Article extends Omit<ArticleMeta, 'vocab'> {
  glossary: Record<string, string>
  paragraphs: Paragraph[]
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`${path}: ${res.status}`)
  return (await res.json()) as T
}

export const loadLibrary = () => getJson<ArticleMeta[]>('articles/index.json')
export const loadArticle = (id: string) => getJson<Article>(`articles/${id}.json`)

// ---------- dictionary (word base of every level, split by first letter) ----------

const letters = new Map<string, Promise<Record<string, Word[]>>>()
let phrases: Promise<Record<string, Word>> | null = null

function letterFile(headword: string) {
  const c = headword[0]?.toLowerCase() ?? '_'
  return /[a-z]/.test(c) ? c : '_'
}

/** Word base entries of a headword ("book" -> book.noun, book.verb). Missing letter files mean none. */
export async function entriesFor(headword: string): Promise<Word[]> {
  const letter = letterFile(headword)
  if (!letters.has(letter)) {
    letters.set(
      letter,
      getJson<Record<string, Word[]>>(`dict/${letter}.json`).catch(() => {
        letters.delete(letter) // retry next time (e.g. offline before it was cached)
        return {}
      }),
    )
  }
  return (await letters.get(letter)!)[headword.toLowerCase()] ?? []
}

export async function phraseEntry(id: string): Promise<Word | undefined> {
  phrases ??= getJson<Record<string, Word>>('dict/phrases.json').catch(() => {
    phrases = null
    return {}
  })
  return (await phrases)[id]
}

// ---------- what the learner knows ----------

export type WordState = 'known' | 'learning' | 'new'

/** A1 words are assumed known: the word base starts at A2. */
const BASELINE = new Set(['A1'])

export interface Knowledge {
  progress: Map<string, Progress>
  queued: Set<string>
}

export async function loadKnowledge(): Promise<Knowledge> {
  const [progress, queued] = await Promise.all([db.progress.toArray(), db.queue.toCollection().primaryKeys()])
  return { progress: new Map(progress.map((p) => [p.wordId, p])), queued: new Set(queued as string[]) }
}

/** "known": A1, or a word base entry that has left the learning steps (FSRS state Review). */
export function stateOf(item: { l?: string; i?: string[] }, kn: Knowledge): WordState {
  if (item.l && BASELINE.has(item.l)) return 'known'
  let learning = false
  for (const id of item.i ?? []) {
    const p = kn.progress.get(id)
    if (p?.card.state === 2) return 'known'
    if (p || kn.queued.has(id)) learning = true
  }
  return learning ? 'learning' : 'new'
}

export interface Coverage {
  known: number // share of running words the learner knows, 0..1
  newWords: number // distinct words not known yet
}

export function coverage(article: ArticleMeta, kn: Knowledge): Coverage {
  let total = 0
  let known = 0
  let newWords = 0
  for (const v of article.vocab) {
    total += v.c
    if (stateOf(v, kn) === 'known') known += v.c
    else newWords++
  }
  return { known: total ? known / total : 1, newWords }
}

/**
 * Reading is most useful when about 95-98% of the words are already known (Nation):
 * enough to follow the text and guess new words from context.
 */
export const TARGET_COVERAGE = 0.95

/** Unread articles closest to the target coverage, preferring ones at or just below it. */
export function recommended(articles: ArticleMeta[], kn: Knowledge, read: Set<string>, count = 3): Set<string> {
  const scored = articles
    .filter((a) => !read.has(a.id))
    .map((a) => {
      const c = coverage(a, kn).known
      // Too easy (> 98%) teaches little; too hard (< 90%) is tiring. Penalize hard texts more.
      const score = c >= TARGET_COVERAGE ? (c - TARGET_COVERAGE) * 2 : (TARGET_COVERAGE - c) * 3
      return { id: a.id, score }
    })
    .sort((a, b) => a.score - b.score)
  return new Set(scored.slice(0, count).map((x) => x.id))
}

export async function addToStudy(word: Word) {
  await db.queue.put({ wordId: word.id, word, addedAt: Date.now() })
}

export async function markRead(id: string) {
  await db.reads.put({ id, at: Date.now() })
}

export async function readIds(): Promise<Set<string>> {
  return new Set((await db.reads.toCollection().primaryKeys()) as string[])
}

// ---------- online lookups (cached, so they keep working offline) ----------

async function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = await db.lookups.get(key)
  if (hit) return hit.value as T
  const value = await fetcher()
  await db.lookups.put({ key, value, at: Date.now() })
  return value
}

export interface Definition {
  pos: string
  definition: string
  example?: string
}

export interface OnlineEntry {
  phonetic?: string
  definitions: Definition[]
}

interface FreeDictionaryEntry {
  phonetic?: string
  phonetics?: { text?: string }[]
  meanings?: { partOfSpeech: string; definitions: { definition: string; example?: string }[] }[]
}

/** English definitions from dictionaryapi.dev (Wiktionary data). null = word not found. */
export function defineOnline(word: string): Promise<OnlineEntry | null> {
  const w = word.toLowerCase()
  return cached(`def:${w}`, async () => {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`dictionary: ${res.status}`)
    const data = (await res.json()) as FreeDictionaryEntry[]
    const definitions: Definition[] = []
    for (const entry of data) {
      for (const m of entry.meanings ?? []) {
        for (const d of m.definitions.slice(0, 2)) {
          definitions.push({ pos: m.partOfSpeech, definition: d.definition, example: d.example })
        }
      }
    }
    const phonetic = data.map((e) => e.phonetic ?? e.phonetics?.find((p) => p.text)?.text).find(Boolean)
    return { phonetic, definitions: definitions.slice(0, 5) }
  })
}

/** Machine translation English -> Azerbaijani (MyMemory). Good enough for a hint, not a dictionary. */
export function translateOnline(text: string): Promise<string> {
  const q = text.trim()
  return cached(`tr:${q}`, async () => {
    const url = `https://api.mymemory.translated.net/get?langpair=en|az&q=${encodeURIComponent(q)}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`translation: ${res.status}`)
    const data = (await res.json()) as { responseStatus: number; responseData?: { translatedText?: string } }
    const out = data.responseData?.translatedText
    if (data.responseStatus !== 200 || !out) throw new Error('translation unavailable')
    return out
  })
}

// ---------- speech for words without a recorded clip ----------

/** Built-in text-to-speech (works offline on iPhone with the system voices). */
export function speak(text: string) {
  if (typeof speechSynthesis === 'undefined') return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'en-US'
  u.rate = 0.9
  speechSynthesis.speak(u)
}

// ---------- text helpers ----------

/** The sentence of a paragraph that contains the word at index `at`. */
export function sentenceAt(paragraph: Paragraph, at: number): string {
  const text = (x: string | Tok) => (typeof x === 'string' ? x : x.t)
  const ends = (x: string | Tok) => typeof x === 'string' && /[.!?]["”]?\s*$/.test(x)
  let start = at
  while (start > 0 && !ends(paragraph[start - 1])) start--
  let end = at
  while (end < paragraph.length - 1 && !ends(paragraph[end])) end++
  const parts = paragraph.slice(start, end + 1).map(text)
  const last = parts.length - 1
  parts[last] = parts[last].replace(/^([^.!?]*[.!?]["”]?).*$/, '$1') // cut at the sentence end
  return parts.join('').trim()
}
