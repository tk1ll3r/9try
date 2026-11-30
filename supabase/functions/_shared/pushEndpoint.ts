// Where a push may be sent: the push services of the browsers, and nowhere else. A browser hands the app an
// address of its push service when notifications are turned on; the app stores it, and the functions POST
// to it. Without this check a signed-in person could store any address and have the server call it.
// No imports, so the web app's tests load it too. The same rule is a check on push_subscriptions (0103).

/** The push services: Chrome, Edge, Opera, Samsung (Google), Firefox (Mozilla), Safari (Apple), old Edge (Windows). */
export const pushServicePattern = /^https:\/\/(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)(\/|$)/;

export function isPushServiceEndpoint(endpoint: string): boolean {
  return pushServicePattern.test(endpoint);
}
