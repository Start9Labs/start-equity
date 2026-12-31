const utf8 = (text: string): number[] => {
  const bytes: number[] = []
  for (const char of text) {
    const c = char.codePointAt(0)!
    if (c < 0x80) bytes.push(c)
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    } else {
      bytes.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 63),
        0x80 | ((c >> 6) & 63),
        0x80 | (c & 63),
      )
    }
  }
  return bytes
}

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5,
  9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
  16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15,
  21,
]
const K = Array.from(
  { length: 64 },
  (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0,
)

/** The MD5 of a string's UTF-8 bytes, as lowercase hex. */
export const md5 = (text: string): string =>
  fileMd5(Uint8Array.from(utf8(text)))

/** The MD5 of a file's bytes, as lowercase hex. */
export function fileMd5(file: Uint8Array): string {
  const length = file.length
  // Whole chunks are read in place; the padded end is copied.
  const whole = length - (length % 64)
  const end = new Uint8Array(length % 64 < 56 ? 64 : 128)
  end.set(file.subarray(whole))
  end[length - whole] = 0x80
  for (let i = 0; i < 8; i++) {
    end[end.length - 8 + i] = Math.floor((length * 8) / 2 ** (8 * i)) & 255
  }

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const m = new Int32Array(16)
  for (let chunk = 0; chunk < whole + end.length; chunk += 64) {
    const bytes = chunk < whole ? file : end
    const start = chunk < whole ? chunk : chunk - whole
    for (let i = 0; i < 16; i++) {
      const at = start + i * 4
      m[i] =
        bytes[at]! |
        (bytes[at + 1]! << 8) |
        (bytes[at + 2]! << 16) |
        (bytes[at + 3]! << 24)
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const sum = (a + f + K[i]! + m[g]!) | 0
      a = d
      d = c
      c = b
      b = (b + ((sum << S[i]!) | (sum >>> (32 - S[i]!)))) | 0
    }
    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }
  return [a0, b0, c0, d0]
    .flatMap(word => [0, 8, 16, 24].map(shift => (word >>> shift) & 255))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}
