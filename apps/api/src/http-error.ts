// Thrown by services when a request should fail with a specific HTTP
// status; the error handler in app.ts turns it into `{ message }`.
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
