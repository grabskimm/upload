import type { ErrorCode, ErrorResponse } from '../shared/api'

/** An error whose message is safe to show to the person using the site. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
  }

  toResponse(): Response {
    const body: ErrorResponse = { error: this.code, message: this.message }
    return Response.json(body, { status: this.status, headers: { 'Cache-Control': 'no-store' } })
  }
}
