const express = require('express');
const cors = require('cors');

const app = express();
const PORT = 3000;

const WIKI = 'https://en.wikipedia.org/w/api.php';
const WD = 'https://www.wikidata.org/w/api.php';

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

const HEADERS = {
    'User-Agent': 'MovieBuzz/1.0 (movie information website)'
};

// ===============================
// API HELPER
// ===============================


// ================
async function getJSON(base, params = {}) {
    const url = new URL(base);

    for (const [key, value] of Object.entries(params)) {
        if (value != null) {
            url.searchParams.set(key, value);
        }
    }

    url.searchParams.set('format', 'json');
    url.searchParams.set('formatversion', '2');

    for (let attempt = 1; attempt <= 4; attempt++) {
        const response = await fetch(url, {
            headers: HEADERS,
            signal: AbortSignal.timeout(45000)
        });

        if (response.ok) {
            return response.json();
        }

        if (response.status === 429 && attempt < 4) {
            const retryAfter = Number(response.headers.get('Retry-After'));
            const waitTime = retryAfter > 0
                ? retryAfter * 1000
                : attempt * 3000;

            console.log(
                `Wikimedia rate limit. Retrying in ${waitTime / 1000} seconds...`
            );

            await new Promise(resolve => setTimeout(resolve, waitTime));
            continue;
        }

        throw new Error(`API error: ${response.status}`);
    }

    throw new Error('Wikimedia request failed after retries.');
}

// HELPERS
// ===============================

function norm(text = '') {
    return String(text)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function unique(arr) {
    return [...new Set(arr.filter(Boolean))];
}

function wikiText(page) {
    return page?.revisions?.[0]?.slots?.main?.content || '';
}

function clean(text = '') {
    return String(text)
        .replace(/<[^>]*>/g, '')
        .replace(/\[\[([^|\]]+\|)?([^\]]+)\]\]/g, '$2')
        .replace(/\[\[([^\]]+)\]\]/g, '$1')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

// ===============================
// MOVIE SEARCH
// ===============================

async function searchMovie(input, selectedPageId = null) {
    const requested = String(input).trim();
    const requestedNorm = norm(requested);
        

    // Search for movie-specific results
    const queries = [
        requested + ' film',
        requested + ' Indian film',
        requested + ' movie'
    ];

    const searchResults = [];

for (const q of queries) {
    const data = await getJSON(WIKI, {
        action: 'query',
        list: 'search',
        srsearch: q,
        srnamespace: 0,
        srlimit: 8
    });

    searchResults.push(data);

    // Wait one second before the next Wikipedia request
    await new Promise(resolve => setTimeout(resolve, 1000));
}

    const results = searchResults.flatMap(
        data => data.query?.search || []
    );

    // Remove duplicate titles
    const seen = new Set();

    const candidates = results.filter(item => {
        const title = norm(item.title);

        if (seen.has(title)) return false;

        seen.add(title);
        return true;
    });

    if (!candidates.length) {
        throw new Error('No movie found. Try adding the movie year.');
    }

    // Score search results
     // Score search results
function score(item) {
    const title = norm(item.title);
    const snippet = norm(item.snippet || '');

    let points = 0;

    // Penalize plain pages that are not movie pages
    if (title === requestedNorm) points -= 20;

    // Prefer movie-specific titles
    if (title.includes('film')) points += 20;
    if (title.includes('movie')) points += 15;

    // Prefer matching the requested name
    if (title.startsWith(requestedNorm)) points += 10;
    if (title.includes(requestedNorm)) points += 5;

    // Prefer movie-related search descriptions
    if (snippet.includes('film')) points += 8;
    if (snippet.includes('movie')) points += 6;
    if (snippet.includes('indian')) points += 5;
    if (snippet.includes('telugu')) points += 5;
    if (snippet.includes('tamil')) points += 4;
    if (snippet.includes('hindi')) points += 4;
    if (snippet.includes('malayalam')) points += 4;
    if (snippet.includes('kannada')) points += 4;

    // Reject non-movie/disambiguation pages
    if (snippet.includes('disambiguation')) points -= 25;
    if (snippet.includes('dictionary')) points -= 25;
    if (snippet.includes('meaning of')) points -= 25;

    return points;
}
    
candidates.sort((a, b) => score(b) - score(a));

// Prefer an exact movie-title match over a similar title.
const exactMoviePages = candidates.filter(item => {
    const title = norm(item.title);

    return (
        title.startsWith(requestedNorm + ' ') &&
        /\bfilm\b/.test(title)
    );
});

const moviePage = exactMoviePages[0];

const selected = selectedPageId
    ? { pageid: Number(selectedPageId), title: requested }
    : (moviePage || candidates[0]);


console.log('Selected Wikipedia page:', selected.title);

    console.log('ALL CANDIDATES:', candidates.map(item => item.title));
console.log('FINAL SELECTED:', selected.title);

    // Get movie page
    const pageData = await getJSON(WIKI, {
    action: 'query',
    pageids: String(selected.pageid),
    prop: 'pageimages|extracts|info|revisions|pageprops',
    inprop: 'url',
    piprop: 'original|thumbnail',
    pithumbsize: 900,
    exintro: true,
    explaintext: true,
    exsentences: 10,
    rvprop: 'content',
    rvslots: 'main'
});

    const page = pageData.query?.pages?.[0];

    if (!page || page.missing) {
        throw new Error('Movie page not found.');
    }

    // ===============================
    // WIKIDATA
    // ===============================

    const qid = page.pageprops?.wikibase_item;
    let entity = {};

    if (qid) {
        const data = await getJSON(WD, {
            action: 'wbgetentities',
            ids: qid,
            props: 'labels|claims',
            languages: 'en'
        });

        entity = data.entities?.[qid] || {};
    }

    function values(property) {
        return (entity.claims?.[property] || [])
            .map(c => c.mainsnak?.datavalue?.value)
            .filter(Boolean);
    }

    function ids(property) {
        return values(property)
            .map(v => v.id)
            .filter(Boolean);
    }

    // Collect people and related entities
    const properties = {
    cast: 'P161',
    director: 'P57',
    producer: 'P162',
    choreographer: 'P1809',
    music: 'P86',
    genre: 'P136',
    language: 'P364',
    country: 'P495'
};

    const allIds = unique(
        Object.values(properties).flatMap(p => ids(p))
    );

    let linked = {};

    if (allIds.length) {
        const data = await getJSON(WD, {
            action: 'wbgetentities',
            ids: allIds.slice(0, 50).join('|'),
            props: 'labels|claims',
            languages: 'en'
        });

        linked = data.entities || {};
    }

    function labels(property) {
        return unique(
            ids(property).map(id =>
                linked[id]?.labels?.en?.value || ''
            )
        ).join(', ');
    }
    function castByGender(genderId) {
    return ids('P161')
        .filter(id => {
            const claims = linked[id]?.claims || {};
            const gender = claims.P21?.[0]?.mainsnak?.datavalue?.value?.id;

            return gender === genderId;
        })
        .map(id => linked[id]?.labels?.en?.value || '')
        .filter(Boolean);
}

const maleCast = castByGender('Q6581097');
const femaleCast = castByGender('Q6581072');

    // ===============================
    // INFOBOX HELPERS
    // ===============================

    const raw = wikiText(page);
    console.log('POSTER FILES IN WIKIPEDIA:', raw.match(/\[\[File:[^\]]+\]\]/gi));

    // Find the complete Wikipedia film infobox,
// including any nested templates.
const infoboxStart = raw.search(
    /\{\{\s*Infobox\s+(?:film|movie)\b/i
);

let box = '';

if (infoboxStart !== -1) {
    let depth = 0;

    for (let i = infoboxStart; i < raw.length - 1; i++) {
        const pair = raw.slice(i, i + 2);

        if (pair === '{{') {
            depth++;
            i++;
        } else if (pair === '}}') {
            depth--;
            i++;

            if (depth === 0) {
                box = raw.slice(infoboxStart, i + 1);
                break;
            }
        }
    }
}

    function field(keys) {
        for (const key of keys) {
            const escaped = key.replace(
                /[.*+?^${}()|[\]\\]/g,
                '\\$&'
            );

            const regex = new RegExp(
                '\\|\\s*' + escaped +
                '\\s*=\\s*([\\s\\S]*?)(?=\\n\\s*\\|\\s*[^\\n=]+\\s*=|\\n\\}\\}|$)',
                'i'
            );

            const match = box.match(regex);

            if (match) return clean(match[1]);
        }

        return '';
    }
    // Read original Wikipedia infobox text without cleaning templates.
function fieldRaw(keys) {
    for (const key of keys) {
        const escaped = key.replace(
            /[.*+?^${}()|[\]\\]/g,
            '\\$&'
        );

        const regex = new RegExp(
            '\\|\\s*' + escaped +
            '\\s*=\\s*([\\s\\S]*?)(?=\\n\\s*\\|\\s*[^\\n=]+\\s*=|\\n\\}\\}|$)',
            'i'
        );

        const match = box.match(regex);

        if (match) return match[1].trim();
    }

    return '';
}

    // ===============================
    // MOVIE DETAILS
    // ===============================

    const releaseValue = values('P577')[0] || {};
const release = releaseValue.time || '';


const extractDate = (page.extract || page.description || '').match(
    /\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/i
);

const infoboxDate = field(['released', 'release date']);

let releaseDate = '';

const months = [
    'January', 'February', 'March', 'April',
    'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'
];

function formatMovieDate(value) {
    if (!value) return '';

    const text = String(value).trim();

    // Handle Wikipedia templates such as {{Film date|2023|12|22|df=yes}}
    const templateMatch = text.match(
        /\{\{\s*(?:Film date|Start date|Date)\s*\|\s*(\d{4})\s*\|\s*(\d{1,2})(?:\s*\|\s*(\d{1,2}))?/i
    );

    if (templateMatch) {
        const year = templateMatch[1];
        const month = Number(templateMatch[2]);
        const day = Number(templateMatch[3] || 1);

        if (month >= 1 && month <= 12) {
            return `${day} ${months[month - 1]} ${year}`;
        }
    }

    // Handle YYYY-MM-DD and YYYY/MM/DD
    const isoMatch = text.match(
        /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/
    );

    if (isoMatch) {
        const year = isoMatch[1];
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);

        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            return `${day} ${months[month - 1]} ${year}`;
        }
    }

    // Handle dates such as 22 December 2023
    const writtenDate = text.match(
        /\b\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}\b/i
    );

    if (writtenDate) return writtenDate[0];

    // Handle dates such as December 22, 2023
    const americanDate = text.match(
        /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/i
    );

    if (americanDate) {
        return `${americanDate[2]} ${americanDate[1]} ${americanDate[3]}`;
    }

    return '';
}

if (extractDate) {
    releaseDate = formatMovieDate(extractDate[0]);
}

if (!releaseDate && infoboxDate) {
    releaseDate = formatMovieDate(infoboxDate);
}

if (!releaseDate && releaseValue.precision >= 11 && release) {
    const match = release.match(/\+(\d{4})-(\d{2})-(\d{2})/);

    if (match) {
        releaseDate = formatMovieDate(
            `${match[1]}-${match[2]}-${match[3]}`
        );
    }
}

    const yearMatch = (
        releaseDate || page.title || page.extract || ''
    ).match(/\b(?:19|20)\d{2}\b/);

    const year = yearMatch ? yearMatch[0] : '';
    console.log('WIKIDATA POSTER FILES:', values('P18'));

    const wikidataPosterFile = values('P18')[0] || '';

const wikidataPoster = wikidataPosterFile
    ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(wikidataPosterFile)}?width=900`
    : '';


let poster =
    page.original?.source ||
    page.thumbnail?.source ||
    wikidataPoster;

let posterAttribution = '';

const posterTitle = page.title
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(film|movie)\b/gi, '')
    .trim();

const posterQueries = [
    `"${page.title}" film poster`,
    `"${posterTitle}" movie poster`,
    `${posterTitle} ${year || ''} Indian film poster`,
    `${posterTitle} Telugu cinema poster`
].filter(Boolean);

function getImageExtension(title = '') {
    return /\.(jpg|jpeg|png|webp)$/i.test(title);
}

function posterNameScore(title = '') {
    const name = title.toLowerCase();
    let score = 0;

    if (/\bposter\b/i.test(name)) score += 5;
    if (name.includes(posterTitle.toLowerCase())) score += 4;
    if (year && name.includes(String(year))) score += 2;
    if (/\b(movie|film|theatrical)\b/i.test(name)) score += 1;

    return score;
}

// 1. Search the selected Wikipedia article for poster images.
if (!poster) {
    try {
        const articleImages = await getJSON(WIKI, {
            action: 'query',
            titles: page.title,
            prop: 'images',
            imlimit: 100
        });

        const articlePages = Object.values(
            articleImages.query?.pages || {}
        );

        const imageFiles = articlePages.flatMap(
            item => item.images || []
        );

        const posterFiles = imageFiles
            .filter(file =>
                getImageExtension(file.title || '') &&
                /poster/i.test(file.title || '')
            )
            .sort((a, b) =>
                posterNameScore(b.title) - posterNameScore(a.title)
            );

        if (posterFiles.length) {
            const imageData = await getJSON(WIKI, {
                action: 'query',
                titles: posterFiles[0].title,
                prop: 'imageinfo',
                iiprop: 'url',
                iiurlwidth: 900
            });

            const imagePages = Object.values(
                imageData.query?.pages || {}
            );

            poster =
                imagePages[0]?.imageinfo?.[0]?.thumburl ||
                imagePages[0]?.imageinfo?.[0]?.url ||
                '';

            if (poster) {
                console.log(
                    'Wikipedia poster found:',
                    posterFiles[0].title
                );
            }
        }
    } catch (error) {
        console.log('Wikipedia poster search failed:', error.message);
    }
}

// 2. Search Wikimedia Commons using several movie-title queries.
if (!poster) {
    for (const query of posterQueries) {
        try {
            console.log('Commons poster query:', query);

            const commons = await getJSON(
                'https://commons.wikimedia.org/w/api.php',
                {
                    action: 'query',
                    generator: 'search',
                    gsrsearch: query,
                    gsrnamespace: 6,
                    gsrlimit: 20,
                    prop: 'imageinfo',
                    iiprop: 'url|extmetadata',
                    iiurlwidth: 900
                }
            );

            const files = Object.values(
                commons.query?.pages || {}
            );

            const matches = files
                .filter(file =>
                    getImageExtension(file.title || '') &&
                    /poster/i.test(file.title || '')
                )
                .sort((a, b) =>
                    posterNameScore(b.title) - posterNameScore(a.title)
                );

            if (matches.length) {
                const info = matches[0].imageinfo?.[0];

                poster = info?.thumburl || info?.url || '';

                const metadata = info?.extmetadata || {};

                posterAttribution = [
                    metadata.Artist?.value,
                    metadata.LicenseShortName?.value,
                    metadata.LicenseUrl?.value
                ].filter(Boolean).join(' | ');

                if (poster) {
                    console.log('Commons poster found:', matches[0].title);
                    break;
                }
            }

            await new Promise(resolve => setTimeout(resolve, 1000));
        } catch (error) {
            console.log('Commons poster search failed:', error.message);
        }
    }
}

// 3. Search Openverse for openly licensed images.
if (!poster) {
    for (const query of posterQueries) {
        try {
            console.log('Openverse poster query:', query);

            const openverseURL = new URL(
                'https://api.openverse.org/v1/images/'
            );

            openverseURL.searchParams.set('q', query);
            openverseURL.searchParams.set('page_size', '20');
            openverseURL.searchParams.set('filter_dead', 'true');

            const response = await fetch(openverseURL, {
                headers: HEADERS,
                signal: AbortSignal.timeout(20000)
            });

            if (!response.ok) {
                console.log('Openverse status:', response.status);
                continue;
            }

            const data = await response.json();

            const results = data.results || [];

            const matchingImage = results.find(image => {
                const imageText = [
                    image.title || '',
                    image.description || '',
                    ...(image.tags || []).map(tag =>
                        typeof tag === 'string' ? tag : tag.name || ''
                    )
                ].join(' ').toLowerCase();

                const title = posterTitle.toLowerCase();

                const titleMatches =
                    title.length > 0 &&
                    imageText.includes(title);

                const posterMatches =
                    /\bposter\b|\bfilm artwork\b|\bmovie artwork\b/i
                        .test(imageText);

                return titleMatches &&
                    posterMatches &&
                    (image.url || image.thumbnail);
            });

            if (matchingImage) {
                poster = matchingImage.url || matchingImage.thumbnail;

                posterAttribution = [
                    matchingImage.creator,
                    matchingImage.license,
                    matchingImage.license_url,
                    matchingImage.foreign_landing_url
                ].filter(Boolean).join(' | ');

                console.log('Openverse poster found:', poster);
                break;
            }

            await new Promise(resolve => setTimeout(resolve, 700));
        } catch (error) {
            console.log('Openverse search failed:', error.message);
        }
    }
}

if (!poster) {
    console.log('No verified matching poster found for:', page.title);
}

console.log('FINAL POSTER URL:', poster);

const starsMatch = (page.extract || '').match(
    /\bstars\s+(.+?)\s+and\s+(.+?)(?:[.,;]|$)/i
);

// Get collection information from Wikidata.
const collectionClaims = values('P2142');

const collectionValue = collectionClaims[0]?.amount || '';

function formatCollection(value) {
    if (!value) return '';

    let text = String(value);

    text = text
        .replace(/<ref\b[^>]*\/\s*>/gi, '')
        .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '');

    // Extract currency templates.
    const templateRegex =
        /\{\{\s*(INR|USD|US\$|₹|Rs\.?)\s*\|\s*([\d,.]+)\s*(crores?|lakhs?|million|billion)?/gi;

    const amounts = [];
    let match;

    while ((match = templateRegex.exec(text)) !== null) {
        const number = Number(match[2].replace(/,/g, ''));

        if (!Number.isFinite(number) || number <= 0) continue;

        const currency = /USD|US\$/i.test(match[1])
            ? 'US$'
            : '₹';

        const unit = match[3] ? ` ${match[3].toLowerCase()}` : '';

        amounts.push(`${currency}${match[2]}${unit}`);
    }

    if (amounts.length) {
        return [...new Set(amounts)].join(' – ');
    }

    // Extract ordinary currency figures.
    const ordinaryMatch = text.match(
        /(?:₹|Rs\.?|INR|US\$|\$)\s*[\d,.]+(?:\s*(?:crores?|lakhs?|million|billion))?/i
    );

    if (ordinaryMatch) {
        const cleaned = ordinaryMatch[0].replace(/\s+/g, ' ').trim();
        const numberMatch = cleaned.match(/[\d,.]+/);

        if (numberMatch && Number(numberMatch[0].replace(/,/g, '')) > 0) {
            return cleaned;
        }
    }

    // Remove Wikipedia formatting without inventing a figure.
    text = text
        .replace(/\{\{[^{}]*\}\}/g, '')
        .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
        .replace(/\[\[|\]\]/g, '')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    return '';
}

let collection = '';

// First check Wikidata.
if (collectionValue) {
    const amount = Number(String(collectionValue).replace(/^\+/, ''));

    if (Number.isFinite(amount) && amount > 0) {
        collection = amount.toLocaleString('en-IN');
    }
}

// Next check common Wikipedia infobox field names.
if (!collection) {
    const collectionFields = [
        'worldwide gross',
        'worldwide box office',
        'worldwide collection',
        'box office',
        'box_office',
        'gross',
        'worldwide_gross',
        'theatrical gross',
        'India gross',
        'domestic gross',
        'collections',
        'collection'
    ];

    for (const key of collectionFields) {
        const value = fieldRaw([key]);

        if (!value) continue;

        const formatted = formatCollection(value);

        if (formatted) {
            collection = formatted;
            break;
        }
    }
}

// Finally check the Wikipedia Box office section.
if (!collection && raw) {
    const sectionMatch = raw.match(
        /^\s*={2,}\s*(?:Box office|Commercial performance)\s*={2,}\s*\n([\s\S]*?)(?=^\s*={2,}\s*[^=].*?={2,}\s*$|$)/im
    );

    if (sectionMatch) {
        const section = sectionMatch[1]
            .replace(/<ref\b[^>]*\/\s*>/gi, '')
            .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '')
            .replace(/<!--[\s\S]*?-->/g, '');

        const sentences = section.match(/[^.!?\n]+[.!?]?/g) || [];

        for (const sentence of sentences) {
            if (!/\b(gross|collection|collected|earned|box office|revenue)\b/i.test(sentence)) {
                continue;
            }

            const formatted = formatCollection(sentence);

            if (formatted) {
                collection = formatted;
                break;
            }
        }
    }
}

    const runtimeValue = values('P2047')[0]?.amount || '';

const runtime = runtimeValue
    ? `${runtimeValue.replace(/^\+/, '')} minutes`
    : field(['runtime', 'running time']);

const songs = unique(
    page.sections
        ?.filter(section =>
            /songs|soundtrack|track list/i.test(section.line || section.title || '')
        )
        .flatMap(section => section.lines || [])
        .map(line => clean(line))
        .filter(Boolean) || []
);
const imdbId = values('P345')[0] || '';
    const movie = {
        // Search Wikimedia Commons for a genuine movie image

        title: page.title,
        year,
        poster,
        posterAttribution,

        hero: field([
    'hero', 'lead_actor', 'lead actor',
    'male_lead', 'male lead'
]) || (starsMatch ? clean(starsMatch[1]) : '') || maleCast[0] || '',

heroine:
    femaleCast[0] ||
    field([
        'heroine',
        'lead_actress',
        'lead actress',
        'female_lead',
        'female lead'
    ]) ||
    '',

        director: labels('P57'),
releaseDate,
collection,
producer: labels('P162'),

musicDirector: labels('P86'),
        language: labels('P364'),
        country: labels('P495'),
        genre: labels('P136'),
        runtime,
        cast: labels('P161'),

        description: page.extract || '',
        story: page.extract || '',
        songs: unique(songs),

        wikipedia: page.fullurl || '',
        imdb: imdbId
            ? `https://www.imdb.com/title/${imdbId}/`
            : ''
    };

    return {
        success: true,
        ...movie,
        movie
    };
}

// ===============================
// API ROUTE
// ===============================


    // ===============================
// MOVIE SEARCH OPTIONS
// ===============================

app.post('/api/movie-options', async (req, res) => {
    const name = String(req.body?.movie || '').trim();

    if (!name) {
        return res.status(400).json({
            success: false,
            message: 'Please enter a movie name.'
        });
    }

    try {
        const queries = [
            `${name} film`,
            `${name} Indian film`,
            `${name} movie`
        ];

        const searchResults = await Promise.all(
            queries.map(q =>
                getJSON(WIKI, {
                    action: 'query',
                    list: 'search',
                    srsearch: q,
                    srnamespace: 0,
                    srlimit: 10
                })
            )
        );

        const results = searchResults.flatMap(
            data => data.query?.search || []
        );

        const seen = new Set();

        const options = results
            .filter(item => {
                const key = norm(item.title);

                if (seen.has(key)) return false;

                seen.add(key);
                return true;
            })
            .filter(item => {
                const text = norm(
                    item.title + ' ' + (item.snippet || '')
                );

                return (
                    text.includes('film') ||
                    text.includes('movie') ||
                    text.includes('telugu') ||
                    text.includes('tamil') ||
                    text.includes('hindi') ||
                    text.includes('malayalam') ||
                    text.includes('kannada')
                );
            })
            .slice(0, 10)
            .map(item => ({
                title: item.title,
                pageid: item.pageid,
                snippet: clean(item.snippet || '')
            }));

        res.json({
            success: true,
            options
        });

    } catch (error) {
        console.error('Movie options error:', error.message);

        res.status(502).json({
            success: false,
            message: 'Could not find matching movies.',
            details: error.message
        });
    }
});
app.post('/api/movie', async (req, res) => {
    const name = String(
        req.body?.movie ||
        req.body?.movieName ||
        req.body?.title ||
        ''
    ).trim();

    if (!name) {
        return res.status(400).json({
            success: false,
            message: 'Please enter a movie name.'
        });
    }

    try {
        const pageId = req.body?.pageid || req.body?.pageId || null;
const result = await searchMovie(name, pageId);
        res.json(result);
    } catch (error) {
        console.error('Movie search error:', error.message);

        res.status(502).json({
            success: false,
            message: 'Could not retrieve movie information.',
            details: error.message
        });
    }
});

// ===============================
// TEST ROUTES
// ===============================

app.get('/api/test', (req, res) => {
    res.json({
        success: true,
        message: 'MovieBuzz server is working.',
        database: 'Not used'
    });
});

app.get('/health', (req, res) => {
    res.json({
        success: true,
        status: 'healthy'
    });
});

// ===============================
// START SERVER
// ===============================

app.listen(PORT, () => {
    console.log('================================');
    console.log('          MOVIEBUZZ');
    console.log(`Running at http://localhost:${PORT}`);
    console.log('Movie data: Wikipedia + Wikidata');
    console.log('Database: Not used');
    console.log('================================');
});