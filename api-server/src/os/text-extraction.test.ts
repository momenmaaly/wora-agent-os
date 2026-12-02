import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env['NODE_ENV'] = 'test';
process.env['WORA_OS_DB'] = ':memory:';

test('readable extraction prefers a citation abstract and drops navigation chrome', async () => {
  const { extractReadableText } = await import('./tools.js');
  const html = `<html><head><title>Paper</title>
    <meta name="citation_abstract" content="We evaluate autonomous software agents on a reproducible benchmark with independent checks." />
    </head><body><nav>Skip to main content Search Login</nav><main><p>Body text.</p></main><footer>Footer links</footer></body></html>`;
  const text = extractReadableText(html);
  assert.match(text, /reproducible benchmark/u);
  assert.match(text, /Body text/u);
  assert.doesNotMatch(text, /Skip to main content|Footer links/u);
});
