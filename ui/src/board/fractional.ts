// Use ASCII order in both Rust and TypeScript. "!" sorts before all legacy keys.
const digits = '!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

export function isOrderKey(key: string): boolean {
  return key.length > 0 && !key.endsWith('!') && [...key].every(char => digits.includes(char))
}

/** A key strictly between the bounds. Null bounds are unbounded. */
export function keyBetween(lower: string | null, upper: string | null): string | undefined {
  if ((lower !== null && !isOrderKey(lower)) || (upper !== null && !isOrderKey(upper))) return
  if (lower !== null && upper !== null && lower >= upper) return

  const start = lower ?? ''
  if (upper === null) return after(start)

  let prefix = ''
  for (let index = 0; index < upper.length; index++) {
    const low = start[index] ?? digits[0]
    const lowIndex = digits.indexOf(low)
    const highIndex = digits.indexOf(upper[index])
    if (lowIndex === highIndex) {
      prefix += low
      continue
    }
    if (highIndex - lowIndex > 1) return prefix + digits[Math.floor((lowIndex + highIndex) / 2)]
    return prefix + low + after(start.slice(index + 1))
  }
  return undefined
}

function after(key: string): string {
  for (let index = key.length - 1; index >= 0; index--) {
    const digit = digits.indexOf(key[index])
    if (digit < digits.length - 1) return key.slice(0, index) + digits[digit + 1]
  }
  return key + digits[Math.floor(digits.length / 2)]
}
