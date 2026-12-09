export type AnswerVerdict = 'almost' | 'correct' | 'wrong'

export type DiffPart = {
  kind: 'extra' | 'missing' | 'same'
  text: string
}

export type AnswerCheck = {
  /** The correct answer, with letters the user left out or got wrong marked "missing". */
  expected: DiffPart[]
  /** What the user typed, with letters that shouldn't be there marked "extra". */
  typed: DiffPart[]
  verdict: AnswerVerdict
}

/** Lower-case, drop apostrophes, turn other punctuation into spaces, and collapse whitespace. */
export function normalizeAnswer(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['‘’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Edit distance that also counts swapped neighbouring letters ("recieve") as a single slip. */
function editDistance(left: string, right: string) {
  const rows = left.length + 1
  const cols = right.length + 1
  const table: number[][] = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) => (row === 0 ? col : col === 0 ? row : 0)),
  )
  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = left[row - 1] === right[col - 1] ? 0 : 1
      table[row][col] = Math.min(table[row - 1][col] + 1, table[row][col - 1] + 1, table[row - 1][col - 1] + cost)
      if (row > 1 && col > 1 && left[row - 1] === right[col - 2] && left[row - 2] === right[col - 1]) {
        table[row][col] = Math.min(table[row][col], table[row - 2][col - 2] + 1)
      }
    }
  }
  return table[left.length][right.length]
}

/** How many slips still count as a spelling mistake rather than a wrong answer. */
function allowedSlips(length: number) {
  if (length <= 3) return 0
  if (length <= 6) return 1
  if (length <= 12) return 2
  return Math.min(6, Math.floor(length * 0.15))
}

function diffParts(typed: string, expected: string) {
  const a = [...typed]
  const b = [...expected]
  const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase()
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = same(a[i], b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const typedParts: DiffPart[] = []
  const expectedParts: DiffPart[] = []
  const push = (parts: DiffPart[], kind: DiffPart['kind'], text: string) => {
    const last = parts[parts.length - 1]
    if (last && last.kind === kind) last.text += text
    else parts.push({ kind, text })
  }

  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(a[i], b[j])) {
      push(typedParts, 'same', a[i])
      push(expectedParts, 'same', b[j])
      i += 1
      j += 1
    } else if (j < b.length && (i >= a.length || lcs[i][j + 1] >= lcs[i + 1][j])) {
      push(expectedParts, 'missing', b[j])
      j += 1
    } else {
      push(typedParts, 'extra', a[i])
      i += 1
    }
  }
  return { expected: expectedParts, typed: typedParts }
}

export function checkAnswer(typed: string, correct: string): AnswerCheck {
  const typedNorm = normalizeAnswer(typed)
  const correctNorm = normalizeAnswer(correct)
  const parts = diffParts(typed.trim(), correct.trim())

  if (!typedNorm || !correctNorm) return { ...parts, verdict: 'wrong' }
  if (typedNorm === correctNorm || typedNorm.replace(/ /g, '') === correctNorm.replace(/ /g, '')) {
    return { ...parts, verdict: 'correct' }
  }

  const slips = editDistance(typedNorm, correctNorm)
  return { ...parts, verdict: slips <= allowedSlips(correctNorm.length) ? 'almost' : 'wrong' }
}
