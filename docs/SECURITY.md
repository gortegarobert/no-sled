# Security

- **State:** 256 random bits in an encrypted cookie that lasts 10 minutes. It is checked before the code is exchanged, and removed afterwards.
- **Session:** the access token lives in an AES-256-GCM cookie: `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, one hour at most. The refresh token is discarded.
- **Writes:** same origin, JSON only, CSRF token, closed schema, two confirmations and the same account that started the session. The server builds the request and always sets `is_private: true`.
- **One attempt:** the server never retries a write. A timeout, a 5xx or an unreadable answer becomes `unknown_outcome`, and the app looks in Hevy before offering to save again.
- **Errors:** Hevy error bodies are never forwarded.
- **Logs:** Worker request logs are off, because the callback URL contains the sign-in code.
- **Build:** fails if a server-only name appears in a public file.

Known limit: without server storage, a stolen state cookie could be replayed within 10 minutes. The sign-in code itself works only once.
