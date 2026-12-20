
const searchForm = document.getElementById("searchForm");
const movieSearch = document.getElementById("movieSearch");
const continueButton = document.getElementById("continueButton");
const searchMessage = document.getElementById("searchMessage");
const homeMovieResult = document.getElementById("homeMovieResult");

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function valueText(value) {
    if (Array.isArray(value)) {
        return value.filter(Boolean).join(", ");
    }

    return String(value ?? "").trim();
}

function showValue(value) {
    return valueText(value) || "Not listed by the source";
}

function showMessage(message, type = "") {
    if (!searchMessage) return;

    searchMessage.textContent = message;
    searchMessage.className = "search-message";

    if (type) {
        searchMessage.classList.add(type);
    }
}

function makeField(label, value, className = "") {
    return `
        <p class="movie-detail">
            <strong>${escapeHTML(label)}:</strong>
            <span class="${escapeHTML(className)}">
                ${escapeHTML(showValue(value))}
            </span>
        </p>
    `;
}

function displayMovie(movie) {
    if (!homeMovieResult) return;

    homeMovieResult.classList.remove("hidden");

    const posterUrl = String(movie.poster || movie.posterUrl || "").trim();

    const posterHTML = posterUrl
        ? `
            <div class="movie-poster-container">
                <img
                    class="real-movie-poster movie-poster"
                    src="${escapeHTML(posterUrl)}"
                    alt="${escapeHTML(movie.title || "Movie")} poster"
                    referrerpolicy="no-referrer"
                    onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"
                >
                <div
                    class="movie-poster-placeholder"
                    style="display:none;"
                >
                    🎬 Poster could not be loaded
                </div>
            </div>
        `
        : `
            <div class="movie-poster-placeholder">
                🎬 No poster supplied by the source
            </div>
        `;

    const songs = Array.isArray(movie.songs) ? movie.songs : [];
    const cast = Array.isArray(movie.cast)
        ? movie.cast
        : valueText(movie.cast).split(",").filter(Boolean);

    const songsHTML = songs.length
        ? `
            <div class="movie-songs">
                <h3>Songs</h3>
                <ol>
                    ${songs.map(song =>
                        `<li>${escapeHTML(song)}</li>`
                    ).join("")}
                </ol>
            </div>
        `
        : `
            <div class="movie-songs">
                <h3>Songs</h3>
                <p>Song list not supplied by the source.</p>
            </div>
        `;

    const sourceLink = (movie.wikipedia || movie.wikipediaUrl)
        ? `
            <p class="movie-source">
                <a
                    href="${escapeHTML(movie.wikipediaUrl)}"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    View Wikipedia source
                </a>
            </p>
        `
        : "";

    const imdbLink = (movie.imdb || movie.imdbUrl)
        ? `
            <p class="movie-source">
                <a
                    href="${escapeHTML(movie.imdbUrl)}"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    View IMDb page
                </a>
            </p>
        `
        : "";

    homeMovieResult.innerHTML = `
        <article class="movie-card">
            <div class="movie-poster-section">
                ${posterHTML}

                <p class="poster-source-label">
                    Poster source:
                    ${escapeHTML(movie.posterSource || "Not listed")}
                </p>
            </div>

            <div class="movie-info">
                <h2>${escapeHTML(movie.title || "Movie")}</h2>

                ${movie.year
                    ? `<p class="movie-year">${escapeHTML(movie.year)}</p>`
                    : ""
                }

                ${makeField("Director", movie.director, "director")}
                ${makeField("Hero", movie.hero, "hero")}
                ${makeField("Heroine", movie.heroine, "heroine")}
                ${makeField("Release Date", movie.releaseDate, "release-date")}
                ${makeField("Collection", movie.collection, "collection")}
                ${makeField("Producer", movie.producer, "producer")}
                ${makeField("Music Director", movie.musicDirector, "music-director")}
                ${makeField("Language", movie.language, "language")}
                ${makeField("Country", movie.country, "country")}
                ${makeField("Genre", movie.genre, "genre")}
                ${makeField("Runtime", movie.runtime, "runtime")}
                ${makeField("Cast", cast, "cast")}

                ${movie.description
                    ? `
                        <div class="movie-description">
                            <h3>Story</h3>
                            <p>${escapeHTML(movie.description)}</p>
                        </div>
                    `
                    : ""
                }

                ${songsHTML}
                ${sourceLink}
                ${imdbLink}
            </div>
        </article>
    `;
}

async function searchMovie(event) {
    if (event) event.preventDefault();

    const movieName = movieSearch?.value.trim();

    if (!movieName) {
        showMessage("Please enter a movie name.", "error");
        movieSearch?.focus();
        return;
    }

    if (!homeMovieResult) {
        showMessage("The result section is missing from index.html.", "error");
        return;
    }

    const searchButton = searchForm?.querySelector(
        'button[type="submit"]'
    );

    if (searchButton) searchButton.disabled = true;
    if (continueButton) {
        continueButton.disabled = true;
        continueButton.textContent = "Searching...";
    }

    homeMovieResult.classList.remove("hidden");
    homeMovieResult.innerHTML = `
        <div class="movie-loading">
            <p>🎬 Finding matching Indian movies...</p>
        </div>
    `;

    try {
        const response = await fetch("/api/movie-options", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ movie: movieName })
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Movie search failed.");
        }

        const options = data.options || [];

        if (!options.length) {
            throw new Error("No matching movies found. Try adding the year or language.");
        }

        homeMovieResult.innerHTML = `
            <h2>Choose the correct movie</h2>
            <p>We found these matching results for "${escapeHTML(movieName)}".</p>
            <div class="movie-options">
                ${options.map(item => `
                    <button
                        type="button"
                        class="movie-option"
                        data-pageid="${Number(item.pageid)}"
                        data-title="${escapeHTML(item.title)}">
                        <strong>${escapeHTML(item.title)}</strong>
                        <span>${item.snippet || ""}</span>
                    </button>
                `).join("")}
            </div>
        `;

        homeMovieResult.querySelectorAll(".movie-option").forEach(button => {
            button.addEventListener("click", async () => {
                const pageid = button.dataset.pageid;
                const title = button.dataset.title;

                homeMovieResult.innerHTML = `
                    <div class="movie-loading">
                        <p>🎬 Loading ${escapeHTML(title)}...</p>
                    </div>
                `;

                try {
                    const detailsResponse = await fetch("/api/movie", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            movie: title,
                            pageid: pageid
                        })
                    });

                    const details = await detailsResponse.json();

                    if (!detailsResponse.ok || !details.success) {
                        throw new Error(
                            details.message || "Could not load movie details."
                        );
                    }

                    const movie = details.movie || details;

                    if (!movie.title) {
                        throw new Error("Movie details were not returned.");
                    }

                    displayMovie(movie);
                    showMessage(`Results loaded for ${movie.title}.`, "success");
                } catch (error) {
                    homeMovieResult.innerHTML = "";
                    showMessage(error.message || "Could not load movie.", "error");
                }
            });
        });

        showMessage(`${options.length} matching movies found. Select one.`, "success");

    } catch (error) {
        homeMovieResult.innerHTML = "";
        showMessage(error.message || "Search failed.", "error");
    } finally {
        if (searchButton) searchButton.disabled = false;

        if (continueButton) {
            continueButton.disabled = false;
            continueButton.textContent = "Continue";
        }
    }
}
if (searchForm) {
    searchForm.addEventListener("submit", searchMovie);
}

if (continueButton) {
    continueButton.addEventListener("click", () => {
        if (searchForm?.requestSubmit) {
            searchForm.requestSubmit();
        } else {
            searchMovie();
        }
    });
}