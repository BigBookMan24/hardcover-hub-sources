import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

// Exercise the published-format bundle through its public methods, entirely offline.
const require = createRequire(import.meta.url)
const identity = value => value
globalThis.App = {
    createRequest: identity,
    createRequestManager: () => ({ schedule: async () => { throw Error('Unexpected request') } }),
    createChapter: identity,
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

// Mock time and the request manager so no real reader requests are needed.
const success = { status: 200, data: { readChapter: { pages: [{ image: images[0] }] } } }
const clock = Date.now
try {
    const start = Date.UTC(2026, 11, 30)
    let now = start
    Date.now = () => now
    for (const [headers, delay] of [
        [{}, 60],
        [{ 'Retry-After': 'invalid' }, 60],
        [{ 'rEtRy-AfTeR': ['15'] }, 15],
        [{ 'retry-after': new Date(start + 120000).toUTCString() }, 120]
    ]) {
        now = start
        const reader = new Atsu()
        let reads = 0
        reader.requestManager.schedule = async request => {
            const url = new URL(request.url)
            if (url.pathname === '/api/manga/allChapters') {
                return { status: 200, data: { chapters: [{ id: 'a', number: 1 }] } }
            }
            assert.equal(url.pathname, '/api/read/chapter')
            return ++reads === 1 ? { status: 429, headers } : success
        }
        const limited = new RegExp(`HTTP 429.*Wait ${delay} seconds`)
        await Promise.all(['a', 'a', 'b'].map(id =>
            assert.rejects(reader.getChapterDetails('title', id), limited)))
        assert.equal((await reader.getChapters('title')).length, 1, 'Chapter listings stay available')
        now += delay * 1000 - 1
        await assert.rejects(reader.getChapterDetails('other', 'c'), /HTTP 429.*Wait 1 second/)
        assert.equal(reads, 1, 'Queued and repeated reads must not hit the rate-limited endpoint')
        now++
        const [first, duplicate, other] = await Promise.all(['title', 'title', 'other'].map(
            title => reader.getChapterDetails(title, 'a')))
        assert.deepEqual(first, duplicate)
        assert.equal(other.mangaId, 'other')
        assert.equal(reads, 3, 'Only concurrent reads of the same title and chapter are shared')
        await reader.getChapterDetails('title', 'a')
        assert.equal(reads, 4, 'Explicit refresh must get fresh image links')
    }
} finally {
    Date.now = clock
}

const recovery = new Atsu()
recovery.requestManager.schedule = async () => { throw Error('Network interrupted') }
await assert.rejects(recovery.getChapterDetails('title', 'a'), /Network interrupted/)
recovery.requestManager.schedule = async () => success
assert.deepEqual((await recovery.getChapterDetails('title', 'a')).pages, [images[0]])
console.log('Verified Atsu chapter request sharing, HTTP 429 cooldowns and recovery.')
