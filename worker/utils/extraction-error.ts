const errors = {
  INVALID_URL: [400, 'Enter a valid HTTP or HTTPS page URL.'],
  BLOCKED_DESTINATION: [403, 'Choose a permitted public destination.'],
  DNS_RESOLUTION_FAILED: [502, 'The destination could not be verified.'],
  UNSAFE_REDIRECT: [422, 'The page redirected to an unsupported destination.'],
  REDIRECT_LIMIT_EXCEEDED: [422, 'The page redirected too many times.'],
  FETCH_TIMEOUT: [504, 'The page took too long to respond.'],
  PAGE_UNAVAILABLE: [502, 'The upstream page is unavailable.'],
  UNSUPPORTED_CONTENT_TYPE: [415, 'Choose a UTF-8 HTML page.'],
  PAGE_TOO_LARGE: [413, 'The page exceeds the extraction size limit.'],
  INSUFFICIENT_CONTENT: [422, 'The page provided insufficient readable evidence.'],
  EXTRACTION_FAILED: [422, 'The page could not be extracted within the supported limits.'],
} as const
export class ExtractionError extends Error {
  constructor(readonly code: keyof typeof errors, readonly upstreamStatus?: number) {
    super(errors[code][1])
  }
  get status() { return errors[this.code][0] }
}
