import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

// Exercise the published-format bundle through its public methods, entirely offline.
const require = createRequire(import.meta.url)
const identity = value => value
globalThis.App = {
    createRequest: identity,
    createRequestManager: () => ({ schedule: async () => { throw Error('Unexpected request') } }),
    createChapterDetails: identity,
    createMangaInfo: identity,
    createSourceManga: identity
}
const { Atsu } = require('../bundles/0.8/Atsu/source.js').Sources
const source = new Atsu()

async function readPages(chapterId, pages) {
    source.requestManager.schedule = async request => {
        const url = new URL(request.url)
        assert.equal(url.pathname, '/api/read/chapter')
        assert.equal(url.searchParams.get('chapterId'), chapterId)
        return { status: 200, data: JSON.stringify({ readChapter: { id: chapterId, pages } }) }
    }
    const result = await source.getChapterDetails('1lXE8', chapterId)
    assert.equal(result.pages.length, pages.length, 'Each entry must survive ordering')
    return result.pages
}

// Return of the Blossoming Blade. Sequential page.number values matched the files
// through 82, then numbered a shuffled list starting at 83 in this sample.
const ordered = count => Array.from({ length: count }, (_, i) => i)
for (const [chapter, id, indices] of [
    [80, 'NdGF95', ordered(14)],
    [81, 'j0pLaq', ordered(22)],
    [82, 'UJShrU', ordered(15)],
    [83, 't0VPv8', [10, 6, 1, 8, 4, 12, 3, 5, 2, 7, 11, 0, 9]],
    [84, 'uqjiIM', [8, 10, 1, 6, 3, 12, 4, 13, 2, 5, 9, 0, 11, 7]],
    [85, 'vXNcex', [11, 2, 5, 9, 13, 0, 7, 8, 12, 1, 6, 10, 3, 4]]
]) {
    const path = n => `/static/pages/${id}/${n}.webp`
    const pages = indices.map((n, number) => ({ number, image: path(n) }))
    const expected = indices.map((_, n) => `https://cdn.atsu.moe${path(n)}`)
    assert.deepEqual(await readPages(id, pages), expected, `Chapter ${chapter} page order and host`)
}

const images = ['alpha', 'beta', 'gamma'].map(name => `https://cdn.atsu.moe/static/pages/test/${name}.webp`)
const opaquePages = numbers => images.map((image, i) => ({ image, number: numbers[i] }))
assert.deepEqual(await readPages('test', opaquePages(['10', 2, '1'])), [images[2], images[1], images[0]])
assert.deepEqual(await readPages('test', opaquePages([2, undefined, 1])), images)
assert.deepEqual(await readPages('test', opaquePages([2, 1, 2])), images)

const cdn = 'https://cdn.atsu.moe/static/pages/'
const numbered = [
    { image: 'https://atsu.moe/static/pages/test/03.webp?size=large', number: 0 },
    { image: 'pages/test/01.webp', number: 1 },
    { image: cdn + 'test/02.webp', number: 2 }
]
assert.deepEqual(await readPages('test', numbered),
    ['test/01.webp', 'test/02.webp', 'test/03.webp?size=large'].map(path => cdn + path))

// A partial set, duplicate index or mixed folders must not override reliable metadata.
for (const paths of [
    ['test/2.webp', 'test/0.webp'],
    ['test/1.webp', 'test/1.webp?alternate'],
    ['test/1.webp', 'other/0.webp']
]) {
    const expected = paths.map(path => cdn + path)
    const pages = expected.map((image, number) => ({ image, number })).reverse()
    assert.deepEqual(await readPages('test', pages), expected)
}

const external = 'https://atsu.moe.example.test/static/pages/test/0.webp'
assert.deepEqual(await readPages('test', [{ image: external, number: 0 }]), [external])
await assert.rejects(readPages('test', []), /no pages/i)

source.requestManager.schedule = async () => ({
    status: 200,
    data: { mangaPage: { title: 'Example', poster: { image: '/static/posters/cover.webp' } } }
})
assert.equal((await source.getMangaDetails('test')).mangaInfo.image, 'https://atsu.moe/static/posters/cover.webp')
console.log('Verified Atsu chapters 80–85, fallback ordering, image hosts and cover handling.')
