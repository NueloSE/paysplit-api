// Tiny HTML pages for the links in auth emails. PaySplit has no frontend yet,
// so these let someone finish verification or a password reset from the email
// alone. All text is ours; the only dynamic value is a token we've already
// checked is 64 hex characters, so nothing here needs escaping.

const TOKEN_FORMAT = /^[a-f0-9]{64}$/;

export function isTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_FORMAT.test(token);
}

export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · PaySplit</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 420px; margin: 64px auto; padding: 0 16px; color: #1a1a1a; }
  h1 { font-size: 22px; }
  label { display: block; margin-top: 12px; font-size: 14px; }
  input { width: 100%; padding: 8px; margin-top: 4px; box-sizing: border-box; }
  button { margin-top: 16px; padding: 10px 16px; }
  .muted { color: #666; font-size: 14px; }
</style>
</head>
<body>
<h1>${title}</h1>
${body}
</body>
</html>`;
}

export function resetPasswordForm(token: string): string {
  return page(
    'Choose a new password',
    `<form method="post" action="/api/v1/auth/reset-password">
  <input type="hidden" name="token" value="${token}">
  <label>New password
    <input type="password" name="password" required minlength="8" maxlength="72" autocomplete="new-password">
  </label>
  <label>Confirm new password
    <input type="password" name="confirmPassword" required minlength="8" maxlength="72" autocomplete="new-password">
  </label>
  <p class="muted">At least 8 characters with upper case, lower case and a number.</p>
  <button type="submit">Update password</button>
</form>`,
  );
}
