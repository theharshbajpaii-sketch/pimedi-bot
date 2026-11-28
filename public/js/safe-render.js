(function exposeSafeRender(root) {
  const escapeHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

  const formatMarkdown = (value) => escapeHtml(value)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/• (.*?)(?=\n|$)/g, '<li>$1</li>')
    .replace(/\n\n/g, '<br><br>')
    .replace(/\n/g, '<br>');

  const safeHttpUrl = (value) => {
    try {
      const url = new URL(String(value ?? '').trim());
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
        ? url.href
        : null;
    } catch (_) {
      return null;
    }
  };

  const api = { escapeHtml, formatMarkdown, safeHttpUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SafeRender = api;
})(globalThis);
