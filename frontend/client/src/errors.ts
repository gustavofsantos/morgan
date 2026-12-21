import type { ErrorCode } from '@morgan/protocol'

/** What a command failed with: the core's error code and its message. */
export class MorganError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
  }

  static from(error: unknown): MorganError {
    if (error instanceof MorganError) return error
    if (typeof error === 'object' && error != null && 'code' in error && 'message' in error) {
      return new MorganError(error.code as ErrorCode, String(error.message))
    }
    return new MorganError('unavailable', String(error))
  }
}
