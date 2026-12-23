import assert from 'node:assert/strict';
import {test} from 'node:test';

const loadDomain = () => import('../../dist/domain/site-exclusion.js');

test('normalizes a single domain without changing its subdomain', async () => {
    const {normalizeSiteDomain} = await loadDomain();
    assert.equal(normalizeSiteDomain(' Example.COM. '), 'example.com');
    assert.equal(normalizeSiteDomain('News.Example.COM'), 'news.example.com');
    assert.equal(normalizeSiteDomain('xn--e1afmkfd.xn--p1ai'), 'xn--e1afmkfd.xn--p1ai');
});

test('enforces DNS label and whole-name lengths', async () => {
    const {normalizeSiteDomain} = await loadDomain();
    const longest = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');
    assert.equal(normalizeSiteDomain(longest), longest);
    assert.throws(() => normalizeSiteDomain(longest + 'd'), /Enter one ASCII domain/);
    assert.throws(() => normalizeSiteDomain(`${'a'.repeat(64)}.com`), /Enter one ASCII domain/);
});

test('rejects empty input, flags, URLs, patterns, addresses and invalid labels', async () => {
    const {normalizeSiteDomain} = await loadDomain();
    assert.throws(() => normalizeSiteDomain('  '), /Enter a domain/);
    for (const input of [
        'example.com another.org', '--help', 'https://example.com/a', '*.example.com',
        '192.0.2.1', '192.0.2.0/24', '2001:db8::1', 'localhost',
        '-news.example', 'news-.example', 'news..example', 'example.com..',
        'exa_mple.com', 'пример.рф', 'exa\nmple.com',
    ]) assert.throws(() => normalizeSiteDomain(input), /Enter one ASCII domain/, input);
});
