function responseMustNotIncludeBody(status: number): boolean {
  return status === 204 || status === 205 || status === 304
}

export function shouldOmitResponseBody(requestMethod: string, status: number): boolean {
  return requestMethod.toUpperCase() === 'HEAD' || responseMustNotIncludeBody(status)
}

export function cancelUnusedResponseBody(response: Response): void {
  void response.body?.cancel().catch(() => {})
}

export function buildProxyResponse(
  response: Response,
  headers: Headers,
  requestMethod: string
): Response {
  const omitBody = shouldOmitResponseBody(requestMethod, response.status)
  if (omitBody) cancelUnusedResponseBody(response)

  // Forward the original stream so SSE and media do not wait for upstream EOF.
  return new Response(omitBody ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
