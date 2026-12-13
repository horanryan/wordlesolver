const form = document.querySelector("#guess-form");
const guessInput = document.querySelector("#guess");
const guessBoxes = document.querySelector(".guess-boxes");
const guessTiles = Array.from(document.querySelectorAll(".guess-tile"));
const undoButton = document.querySelector("#undo-button");
const statusOutput = document.querySelector("#status");
const bestGuessOutput = document.querySelector("#best-guess");
const candidateCountOutput = document.querySelector("#candidate-count");
const recommendationsOutput = document.querySelector("#guess-recommendations");
const possibleAnswersOutput = document.querySelector("#possible-answers");
const historyOutput = document.querySelector("#history");
const keyboardKeys = Array.from(document.querySelectorAll(".keyboard-key"));
const hardModeToggle = document.querySelector("#hard-mode-toggle");
const revealPanel = document.querySelector("#reveal");
const revealButton = document.querySelector("#reveal-button");
const revealAnswerOutput = document.querySelector("#reveal-answer");
const MAX_GUESSES = 6;
const boardSection = document.querySelector("#board");
const emptyRowsOutput = document.querySelector("#empty-rows");
const boardHint = document.querySelector("#board-hint");
const toastOutput = document.querySelector("#toast");
const resultsSheet = document.querySelector("#results-sheet");
const openResultsButton = document.querySelector("#open-results");
const closeResultsButton = document.querySelector("#close-results");
const sheetHeader = document.querySelector("#sheet-header");
let toastTimer = null;
const sideResults = document.querySelector("#side-results");
const sheetBody = document.querySelector("#sheet-body");
const resultsContent = document.querySelector("#results-content");
const wideLayout = window.matchMedia("(orientation: landscape) and (min-width: 700px)");

// On wide screens the results live beside the board; on phones they live in
// the pull-up sheet. Move the same content between the two.
function placeResults() {
  if (wideLayout.matches) {
    if (resultsSheet.open) {
      resultsSheet.classList.remove("closing");
      resultsSheet.close();
    }

    sideResults.append(resultsContent);
  } else {
    sheetBody.append(resultsContent);
  }
}

wideLayout.addEventListener("change", placeResults);
placeResults();
const feedbackOrder = ["absent", "present", "correct"];
const feedbackValues = {
  absent: 0,
  present: 1,
  correct: 2
};
const feedbackRank = {
  absent: 1,
  present: 2,
  correct: 3
};
const EXACT_SCORING_LIMIT = 350;
const PARTITION_COUNT = 243;
const MAX_SUGGESTION_CACHE_SIZE = 60;
const appState = {
  answerCount: 0,
  guessCount: 0,
  answersLoaded: false,
  guessesLoaded: false,
  offlineReady: false
};
let answerWords = [];
let guessWords = [];
let guessMetas = [];
let guessWordSet = new Set();
let possibleAnswers = [];
let feedbackStates = Array(5).fill("absent");
const submittedClues = [];
const suggestionCache = new Map();
let solverWorker = null;
let workerReady = false;
let suggestionRequestId = 0;
let suggestionTimer = null;

function cacheSuggestion(signature, suggestion) {
  if (suggestionCache.size >= MAX_SUGGESTION_CACHE_SIZE) {
    suggestionCache.delete(suggestionCache.keys().next().value);
  }

  suggestionCache.set(signature, suggestion);
}

// Offer the reveal only when a loss is possible: one guess left and more than
// one word still fits. With a single word left, the best guess already is it.
function updateRevealOffer(possibleCount) {
  const showOffer = submittedClues.length === MAX_GUESSES - 1 && possibleCount > 1;
  revealPanel.hidden = !showOffer;
  revealButton.hidden = false;
  revealAnswerOutput.textContent = "";
}

function getLocalDateKey() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

async function revealAnswer() {
  revealButton.disabled = true;
  revealAnswerOutput.textContent = "Looking up today's answer…";

  try {
    const response = await fetch("today.json", { cache: "no-store" });

    if (!response.ok) {
      throw new Error("today.json unavailable");
    }

    const data = await response.json();
    const encoded = data.answers && data.answers[getLocalDateKey()];

    if (!encoded) {
      revealAnswerOutput.textContent = "Today's answer isn't available yet. Try again in a few minutes.";
      return;
    }

    const answer = atob(encoded).trim().toLowerCase();
    const fitsClues = submittedClues.every((clue) => {
      return getWordleFeedbackCode(answer, clue.guess) === encodeFeedback(clue.feedback);
    });

    revealAnswerOutput.replaceChildren("Today's answer: ");
    const word = document.createElement("strong");
    word.textContent = answer;
    revealAnswerOutput.append(word);

    if (!fitsClues) {
      revealAnswerOutput.append(" (doesn't match your clues; check the tile colors)");
    }

    revealButton.hidden = true;
  } catch {
    revealAnswerOutput.textContent = "Couldn't load today's answer. Check your connection and try again.";
  } finally {
    revealButton.disabled = false;
  }
}

function renderSuggestion(bestGuess, possibleCount, suggestions = [], answerPreview = []) {
  updateRevealOffer(possibleCount);
  const modeLabel = hardModeToggle.checked ? " · Hard Mode" : "";
  const message = `${possibleCount.toLocaleString()} possible answer${possibleCount === 1 ? "" : "s"} remaining${modeLabel}.`;
  bestGuessOutput.textContent = bestGuess || "-----";
  candidateCountOutput.textContent = message;
  recommendationsOutput.replaceChildren();
  suggestions.forEach(({ word, information, worstCase }, index) => {
    const button = document.createElement("button");
    button.className = "guess-recommendation";
    button.type = "button";
    button.dataset.guess = word;
    button.setAttribute("aria-label", `Use ${word.toUpperCase()} as your next guess`);
    const rank = document.createElement("span");
    rank.className = "recommendation-rank";
    rank.textContent = String(index + 1);
    const recommendationWord = document.createElement("span");
    recommendationWord.className = "recommendation-word";
    recommendationWord.textContent = word;
    const detail = document.createElement("span");
    detail.className = "recommendation-detail";
    detail.textContent = Number.isFinite(information) && Number.isFinite(worstCase)
      ? `${information.toFixed(2)} bits · ${worstCase} max`
      : "Fast rank";
    button.append(rank, recommendationWord, detail);
    recommendationsOutput.append(button);
  });

  possibleAnswersOutput.replaceChildren();
  if (!submittedClues.length) {
    possibleAnswersOutput.textContent = "Add a clue to narrow down the answer list.";
  } else if (!possibleCount) {
    possibleAnswersOutput.textContent = "No matching answers. Check the tile colors in your clues.";
  } else {
    answerPreview.forEach((word) => {
      const answer = document.createElement("span");
      answer.className = "possible-answer";
      answer.textContent = word;
      possibleAnswersOutput.append(answer);
    });

    if (possibleCount > answerPreview.length) {
      const remaining = document.createElement("span");
      remaining.className = "answers-overflow";
      remaining.textContent = `+${(possibleCount - answerPreview.length).toLocaleString()} more`;
      possibleAnswersOutput.append(remaining);
    }
  }

  return message;
}

function prepareSynchronousSolver() {
  if (!guessMetas.length) {
    guessMetas = guessWords.map(createWordMeta);
  }
}

function useSynchronousFallback(message) {
  clearTimeout(suggestionTimer);
  suggestionTimer = null;

  if (solverWorker) {
    solverWorker.onerror = null;
    solverWorker.terminate();
  }

  solverWorker = null;
  workerReady = false;
  prepareSynchronousSolver();
  renderStatus(message);
  updateSuggestion();
}

function startSolverWorker() {
  if (!("Worker" in window)) {
    return false;
  }

  try {
    solverWorker = new Worker("solver-worker.js");
    solverWorker.addEventListener("message", (event) => {
      if (event.data.type === "ready") {
        workerReady = true;
        updateSuggestion();
        return;
      }

      if (event.data.type !== "suggestion" || event.data.requestId !== suggestionRequestId) {
        return;
      }

      const message = renderSuggestion(
        event.data.bestGuess,
        event.data.possibleCount,
        event.data.suggestions,
        event.data.answerPreview
      );
      cacheSuggestion(getClueSignature(), {
        bestGuess: event.data.bestGuess,
        possibleCount: event.data.possibleCount,
        suggestions: event.data.suggestions,
        answerPreview: event.data.answerPreview,
        message
      });
    });
    solverWorker.addEventListener("error", () => {
      useSynchronousFallback("Fast solver unavailable; using compatibility mode.");
    }, { once: true });
    solverWorker.postMessage({
      type: "initialize",
      answers: answerWords,
      guesses: guessWords
    });
    return true;
  } catch {
    solverWorker = null;
    return false;
  }
}

function showToast(message) {
  clearTimeout(toastTimer);
  toastOutput.textContent = message;
  toastOutput.classList.add("visible");
  toastTimer = setTimeout(() => {
    toastOutput.classList.remove("visible");
  }, 2200);
}

function renderStatus(message) {
  if (message) {
    showToast(message);
    return;
  }

  if (appState.answersLoaded && appState.guessesLoaded && appState.offlineReady) {
    statusOutput.textContent = `Loaded ${appState.answerCount.toLocaleString()} possible answers and ${appState.guessCount.toLocaleString()} valid guesses from the repository word lists. Not the official NYT word lists. Offline support is installed.`;
    return;
  }

  if (appState.answersLoaded && appState.guessesLoaded) {
    statusOutput.textContent = `Loaded ${appState.answerCount.toLocaleString()} possible answers and ${appState.guessCount.toLocaleString()} valid guesses from the repository word lists. Not the official NYT word lists.`;
    return;
  }

  statusOutput.textContent = "Loading dictionaries.";
}

function parseWordList(text) {
  return [...new Set(text
    .split(/\s+/)
    .map((word) => word.trim().toLowerCase())
    .filter((word) => /^[a-z]{5}$/.test(word)))];
}

async function loadWordList(path) {
  const response = await fetch(path);

  if (!response.ok) {
    throw new Error(`Could not load ${path}`);
  }

  return parseWordList(await response.text());
}

function getUniqueLetters(word) {
  const letters = [];

  for (let index = 0; index < word.length; index += 1) {
    const letter = word[index];

    if (!letters.includes(letter)) {
      letters.push(letter);
    }
  }

  return letters;
}

function createWordMeta(word) {
  return {
    word,
    letters: word.split(""),
    uniqueLetters: getUniqueLetters(word)
  };
}

async function loadDictionaries() {
  try {
    const [loadedAnswers, loadedGuesses] = await Promise.all([
      loadWordList("answers.txt"),
      loadWordList("valid-guesses.txt")
    ]);

    answerWords = loadedAnswers;
    guessWords = [...new Set([...loadedGuesses, ...loadedAnswers])];
    guessWordSet = new Set(guessWords);
    possibleAnswers = answerWords;
    appState.answerCount = answerWords.length;
    appState.guessCount = guessWords.length;
    appState.answersLoaded = true;
    appState.guessesLoaded = true;
    if (startSolverWorker()) {
      bestGuessOutput.textContent = "-----";
      candidateCountOutput.textContent = "Preparing the fast solver…";
    } else {
      prepareSynchronousSolver();
      updateSuggestion();
    }
    renderStatus();
  } catch {
    renderStatus("Dictionaries could not be loaded.");
  }
}

function syncGuessTiles() {
  const letters = guessInput.value.toUpperCase().split("");

  guessTiles.forEach((tile, index) => {
    tile.textContent = letters[index] || "";
    tile.classList.toggle("filled", Boolean(letters[index]));
    tile.classList.remove("absent", "present", "correct");

    if (letters[index]) {
      tile.classList.add(feedbackStates[index]);
    }
  });
}

function updateGuess(value) {
  const nextGuess = value.toLowerCase().replace(/[^a-z]/g, "").slice(0, 5);
  const previousLength = guessInput.value.length;
  guessInput.value = nextGuess;

  if (nextGuess.length > previousLength) {
    for (let index = previousLength; index < nextGuess.length; index += 1) {
      feedbackStates[index] = "absent";
    }
  }

  syncGuessTiles();
}

function cycleFeedback(index) {
  if (!guessInput.value[index]) {
    return;
  }

  const currentIndex = feedbackOrder.indexOf(feedbackStates[index]);
  feedbackStates[index] = feedbackOrder[(currentIndex + 1) % feedbackOrder.length];
  syncGuessTiles();
}

function encodeFeedback(feedback) {
  return feedback.reduce((code, state) => {
    return code * 3 + feedbackValues[state];
  }, 0);
}

function getClueSignature() {
  const clues = submittedClues
    .map((clue) => `${clue.guess}:${encodeFeedback(clue.feedback)}`)
    .join("|");

  return `${hardModeToggle.checked ? "hard" : "normal"}|${clues}`;
}

function getHardModeConstraints() {
  const requiredPositions = Array.from({ length: 5 }, () => new Set());
  const forbiddenPositions = Array.from({ length: 5 }, () => new Set());
  const minimumCounts = {};

  submittedClues.forEach((clue) => {
    const clueCounts = {};

    clue.feedback.forEach((state, index) => {
      const letter = clue.guess[index];

      if (state === "correct") {
        requiredPositions[index].add(letter);
      } else if (state === "present") {
        forbiddenPositions[index].add(letter);
      }

      if (state === "correct" || state === "present") {
        clueCounts[letter] = (clueCounts[letter] || 0) + 1;
      }
    });

    Object.entries(clueCounts).forEach(([letter, count]) => {
      minimumCounts[letter] = Math.max(minimumCounts[letter] || 0, count);
    });
  });

  return { requiredPositions, forbiddenPositions, minimumCounts };
}

function isValidHardModeGuess(word, constraints) {
  for (let index = 0; index < 5; index += 1) {
    const requiredLetters = constraints.requiredPositions[index];

    if (requiredLetters.size > 1 || (requiredLetters.size === 1 && !requiredLetters.has(word[index]))) {
      return false;
    }

    if (constraints.forbiddenPositions[index].has(word[index])) {
      return false;
    }
  }

  const wordCounts = {};
  word.split("").forEach((letter) => {
    wordCounts[letter] = (wordCounts[letter] || 0) + 1;
  });

  return Object.entries(constraints.minimumCounts).every(([letter, count]) => {
    return (wordCounts[letter] || 0) >= count;
  });
}

function getEligibleGuesses() {
  if (!hardModeToggle.checked || !submittedClues.length) {
    return guessMetas;
  }

  const constraints = getHardModeConstraints();
  return guessMetas.filter((guess) => isValidHardModeGuess(guess.word, constraints));
}

function getWordleFeedbackCode(answer, guess) {
  let code = 0;
  const result = [0, 0, 0, 0, 0];
  const remaining = {};

  for (let index = 0; index < 5; index += 1) {
    if (answer[index] === guess[index]) {
      result[index] = feedbackValues.correct;
    } else {
      remaining[answer[index]] = (remaining[answer[index]] || 0) + 1;
    }
  }

  for (let index = 0; index < 5; index += 1) {
    const letter = guess[index];

    if (result[index] === feedbackValues.correct) {
      continue;
    }

    if (remaining[letter]) {
      result[index] = feedbackValues.present;
      remaining[letter] -= 1;
    }
  }

  for (let index = 0; index < 5; index += 1) {
    code = code * 3 + result[index];
  }

  return code;
}

function scoreGuessByPartitions(guess, candidates) {
  const buckets = new Uint16Array(PARTITION_COUNT);

  candidates.forEach((answer) => {
    buckets[getWordleFeedbackCode(answer, guess)] += 1;
  });

  let expectedRemainingScore = 0;
  let worstBucketSize = 0;

  buckets.forEach((bucketSize) => {
    if (!bucketSize) {
      return;
    }

    expectedRemainingScore += bucketSize * bucketSize;
    worstBucketSize = Math.max(worstBucketSize, bucketSize);
  });

  return {
    expectedRemainingScore,
    worstBucketSize
  };
}

function getFastGuess(candidates, eligibleGuesses) {
  const positionCounts = Array.from({ length: 5 }, () => ({}));
  const letterCounts = {};
  const candidateSet = new Set(candidates);

  candidates.forEach((answer) => {
    getUniqueLetters(answer).forEach((letter) => {
      letterCounts[letter] = (letterCounts[letter] || 0) + 1;
    });

    for (let index = 0; index < 5; index += 1) {
      const letter = answer[index];
      positionCounts[index][letter] = (positionCounts[index][letter] || 0) + 1;
    }
  });

  const bestGuess = eligibleGuesses.reduce((best, guess) => {
    let score = candidateSet.has(guess.word) ? 0.5 : 0;

    guess.letters.forEach((letter, index) => {
      score += (positionCounts[index][letter] || 0) * 1.4;
    });

    guess.uniqueLetters.forEach((letter) => {
      score += letterCounts[letter] || 0;
    });

    if (!best || score > best.score || (score === best.score && guess.word < best.word)) {
      return {
        word: guess.word,
        score
      };
    }

    return best;
  }, null);

  return bestGuess ? bestGuess.word : "";
}

function isBetterGuess(candidate, best) {
  if (!best) {
    return true;
  }

  if (candidate.expectedRemainingScore !== best.expectedRemainingScore) {
    return candidate.expectedRemainingScore < best.expectedRemainingScore;
  }

  if (candidate.worstBucketSize !== best.worstBucketSize) {
    return candidate.worstBucketSize < best.worstBucketSize;
  }

  if (candidate.isPossibleAnswer !== best.isPossibleAnswer) {
    return candidate.isPossibleAnswer;
  }

  return candidate.word < best.word;
}

function getBestGuess(candidates) {
  if (!candidates.length) {
    return "";
  }

  const eligibleGuesses = getEligibleGuesses();

  if (!eligibleGuesses.length) {
    return "";
  }

  if (candidates.length === 1 && eligibleGuesses.some((guess) => guess.word === candidates[0])) {
    return candidates[0];
  }

  if (candidates.length > EXACT_SCORING_LIMIT) {
    return getFastGuess(candidates, eligibleGuesses);
  }

  const candidateSet = new Set(candidates);
  const eligibleWords = eligibleGuesses.map((guess) => guess.word);
  const eligibleWordSet = new Set(eligibleWords);
  const eligibleCandidates = candidates.filter((word) => eligibleWordSet.has(word));
  const guessesToScore = candidates.length <= 2 && eligibleCandidates.length
    ? eligibleCandidates
    : eligibleWords;
  const bestGuess = guessesToScore.reduce((best, word) => {
    const score = scoreGuessByPartitions(word, candidates);
    const candidate = {
      word,
      isPossibleAnswer: candidateSet.has(word),
      ...score
    };

    if (isBetterGuess(candidate, best)) {
      return candidate;
    }

    return best;
  }, null);

  return bestGuess ? bestGuess.word : "";
}

// The board always shows at least six rows, like the real game, so the
// layout never jumps as clues are added.
function renderEmptyRows() {
  const totalRows = Math.max(MAX_GUESSES, submittedClues.length + 1);
  const emptyCount = totalRows - submittedClues.length - 1;
  boardSection.style.setProperty("--rows", String(totalRows));
  emptyRowsOutput.replaceChildren();

  for (let rowIndex = 0; rowIndex < emptyCount; rowIndex += 1) {
    const row = document.createElement("div");
    row.className = "empty-row";

    for (let tileIndex = 0; tileIndex < 5; tileIndex += 1) {
      const tile = document.createElement("span");
      tile.className = "tile";
      row.append(tile);
    }

    emptyRowsOutput.append(row);
  }

  boardHint.hidden = submittedClues.length > 0;
}

function renderHistory() {
  historyOutput.innerHTML = "";
  undoButton.disabled = submittedClues.length === 0;
  renderEmptyRows();

  submittedClues.forEach((clue, clueIndex) => {
    const row = document.createElement("div");
    row.className = "history-row";

    clue.guess.split("").forEach((letter, index) => {
      const tile = document.createElement("span");
      tile.className = `tile ${clue.feedback[index]}`;
      tile.textContent = letter;
      tile.tabIndex = 0;
      tile.dataset.clueIndex = clueIndex;
      tile.dataset.tileIndex = index;
      tile.setAttribute("role", "button");
      tile.setAttribute("aria-label", `${letter.toUpperCase()} is ${clue.feedback[index]}. Tap to change.`);
      row.append(tile);
    });

    historyOutput.append(row);
  });

  renderKeyboardFeedback();
}

function cycleSubmittedFeedback(clueIndex, tileIndex) {
  const clue = submittedClues[clueIndex];
  const currentIndex = feedbackOrder.indexOf(clue.feedback[tileIndex]);
  clue.feedback[tileIndex] = feedbackOrder[(currentIndex + 1) % feedbackOrder.length];
  updateSuggestion();
  renderHistory();
  renderStatus(`${clue.guess.toUpperCase()} clue updated.`);
}

function renderKeyboardFeedback() {
  const letterFeedback = {};

  submittedClues.forEach((clue) => {
    clue.guess.split("").forEach((letter, index) => {
      const state = clue.feedback[index];

      if (!letterFeedback[letter] || feedbackRank[state] > feedbackRank[letterFeedback[letter]]) {
        letterFeedback[letter] = state;
      }
    });
  });

  keyboardKeys.forEach((key) => {
    const letter = key.dataset.key;
    key.classList.remove("absent", "present", "correct");

    if (letterFeedback[letter]) {
      key.classList.add(letterFeedback[letter]);
    }
  });
}

function updateSuggestion() {
  if (!answerWords.length) {
    return;
  }

  const requestId = ++suggestionRequestId;
  clearTimeout(suggestionTimer);
  suggestionTimer = null;
  const signature = getClueSignature();
  const cachedSuggestion = suggestionCache.get(signature);

  if (cachedSuggestion) {
    renderSuggestion(
      cachedSuggestion.bestGuess,
      cachedSuggestion.possibleCount ?? possibleAnswers.length,
      cachedSuggestion.suggestions || [],
      cachedSuggestion.answerPreview || possibleAnswers.slice(0, 50)
    );
    return;
  }

  if (solverWorker) {
    if (!workerReady) {
      bestGuessOutput.textContent = "-----";
      candidateCountOutput.textContent = "Preparing the fast solver…";
      return;
    }

    candidateCountOutput.textContent = "Finding the best next guess…";
    suggestionTimer = setTimeout(() => {
      if (requestId !== suggestionRequestId || !solverWorker || !workerReady) {
        return;
      }

      solverWorker.postMessage({
        type: "suggest",
        requestId,
        clues: submittedClues.map((clue) => ({
          guess: clue.guess,
          feedback: [...clue.feedback]
        })),
        hardMode: hardModeToggle.checked
      });
      suggestionTimer = null;
    }, 40);
    return;
  }

  const clueCodes = submittedClues.map((clue) => ({
    guess: clue.guess,
    feedbackCode: encodeFeedback(clue.feedback)
  }));

  possibleAnswers = clueCodes.length
    ? answerWords.filter((answer) => {
        return clueCodes.every((clue) => getWordleFeedbackCode(answer, clue.guess) === clue.feedbackCode);
      })
    : answerWords;

  const bestGuess = getBestGuess(possibleAnswers);
  const suggestions = bestGuess
    ? [{ word: bestGuess, information: null, worstCase: null }]
    : [];
  const answerPreview = possibleAnswers.slice(0, 50);
  const message = renderSuggestion(bestGuess, possibleAnswers.length, suggestions, answerPreview);
  cacheSuggestion(signature, {
    bestGuess,
    possibleAnswers,
    possibleCount: possibleAnswers.length,
    suggestions,
    answerPreview,
    message
  });
}

function resetCurrentGuess() {
  guessInput.value = "";
  feedbackStates = Array(5).fill("absent");
  syncGuessTiles();
}

guessBoxes.addEventListener("click", () => {
  guessBoxes.focus();
});

guessTiles.forEach((tile, index) => {
  tile.addEventListener("click", (event) => {
    event.stopPropagation();
    cycleFeedback(index);
    guessBoxes.focus();
  });
});

recommendationsOutput.addEventListener("click", (event) => {
  const button = event.target.closest("[data-guess]");

  if (!button) {
    return;
  }

  updateGuess(button.dataset.guess);
  closeResults();
  guessBoxes.focus();
});

function openResults() {
  if (resultsSheet.open || wideLayout.matches) {
    return;
  }

  resultsSheet.classList.remove("closing");
  resultsSheet.style.removeProperty("--drag");
  resultsSheet.style.transform = "";
  resultsSheet.showModal();
}

function closeResults() {
  if (!resultsSheet.open || resultsSheet.classList.contains("closing")) {
    return;
  }

  resultsSheet.classList.add("closing");
  resultsSheet.addEventListener("animationend", () => {
    resultsSheet.classList.remove("closing");
    resultsSheet.style.transform = "";
    resultsSheet.close();
  }, { once: true });
}

// iOS can still rubber-band a page whose body doesn't scroll. Block touch
// scrolling everywhere except inside the results sheet's own list.
document.addEventListener("touchmove", (event) => {
  if (!event.target.closest(".sheet-scroll")) {
    event.preventDefault();
  }
}, { passive: false });

openResultsButton.addEventListener("click", openResults);
closeResultsButton.addEventListener("click", closeResults);

// Tapping the dimmed area outside the sheet closes it.
resultsSheet.addEventListener("click", (event) => {
  if (event.target === resultsSheet) {
    closeResults();
  }
});

// Escape closes with the same animation as the other ways out.
resultsSheet.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeResults();
});

// Drag the sheet's header down to dismiss it, like an iOS sheet.
let dragStartY = null;
let dragOffset = 0;

sheetHeader.addEventListener("pointerdown", (event) => {
  if (event.target.closest("button")) {
    return;
  }

  dragStartY = event.clientY;
  dragOffset = 0;
  sheetHeader.setPointerCapture(event.pointerId);
  resultsSheet.style.animation = "none";
});

sheetHeader.addEventListener("pointermove", (event) => {
  if (dragStartY === null) {
    return;
  }

  dragOffset = Math.max(0, event.clientY - dragStartY);
  resultsSheet.style.transform = `translateY(${dragOffset}px)`;
});

function endSheetDrag() {
  if (dragStartY === null) {
    return;
  }

  dragStartY = null;
  resultsSheet.style.animation = "";

  if (dragOffset > 90) {
    resultsSheet.style.setProperty("--drag", `${dragOffset}px`);
    resultsSheet.style.transform = "";
    closeResults();
  } else {
    resultsSheet.style.transition = "transform 180ms ease";
    resultsSheet.style.transform = "";
    setTimeout(() => {
      resultsSheet.style.transition = "";
    }, 200);
  }
}

sheetHeader.addEventListener("pointerup", endSheetDrag);
sheetHeader.addEventListener("pointercancel", endSheetDrag);

historyOutput.addEventListener("click", (event) => {
  const tile = event.target.closest(".history-row .tile");

  if (!tile) {
    return;
  }

  cycleSubmittedFeedback(Number(tile.dataset.clueIndex), Number(tile.dataset.tileIndex));
});

historyOutput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  const tile = event.target.closest(".history-row .tile");

  if (!tile) {
    return;
  }

  event.preventDefault();
  cycleSubmittedFeedback(Number(tile.dataset.clueIndex), Number(tile.dataset.tileIndex));
});

keyboardKeys.forEach((key) => {
  key.addEventListener("click", () => {
    const keyValue = key.dataset.key;

    if (keyValue === "backspace") {
      updateGuess(guessInput.value.slice(0, -1));
      return;
    }

    if (keyValue === "enter") {
      form.requestSubmit();
      return;
    }

    updateGuess(guessInput.value + keyValue);
  });
});

document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || resultsSheet.open) {
    return;
  }

  if (event.key === "Backspace") {
    event.preventDefault();
    updateGuess(guessInput.value.slice(0, -1));
    return;
  }

  if (event.key === "Enter") {
    event.preventDefault();
    form.requestSubmit();
    return;
  }

  if (/^[a-z]$/i.test(event.key)) {
    event.preventDefault();
    updateGuess(guessInput.value + event.key);
  }
});

guessInput.addEventListener("input", () => {
  updateGuess(guessInput.value);
});

revealButton.addEventListener("click", revealAnswer);

undoButton.addEventListener("click", () => {
  if (!submittedClues.length) {
    return;
  }

  const removedClue = submittedClues.pop();
  renderHistory();
  updateSuggestion();
  renderStatus(`${removedClue.guess.toUpperCase()} removed.`);
  guessBoxes.focus();
});

hardModeToggle.addEventListener("change", () => {
  try {
    localStorage.setItem("wordle-solver-hard-mode", hardModeToggle.checked ? "true" : "false");
  } catch {
    // The toggle still works when browser storage is unavailable.
  }

  updateSuggestion();
  renderStatus(`Hard Mode ${hardModeToggle.checked ? "enabled" : "disabled"}.`);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const guess = guessInput.value.trim().toLowerCase();

  if (!/^[a-z]{5}$/.test(guess)) {
    renderStatus("Enter five letters before submitting.");
    return;
  }

  if (appState.guessesLoaded && !guessWordSet.has(guess)) {
    renderStatus(`${guess.toUpperCase()} is not in the valid guesses list.`);
    return;
  }

  submittedClues.push({
    guess,
    feedback: [...feedbackStates]
  });
  updateSuggestion();
  renderHistory();
  renderStatus(`${guess.toUpperCase()} added as a clue.`);
  resetCurrentGuess();
});

try {
  hardModeToggle.checked = localStorage.getItem("wordle-solver-hard-mode") === "true";
} catch {
  hardModeToggle.checked = false;
}

renderEmptyRows();
loadDictionaries();

if ("serviceWorker" in navigator) {
  // A new version installs in the background, but this page keeps running the
  // old files until it reloads. When the new service worker takes control,
  // reload once so the update shows up right away. (Skipped on the very first
  // install, when there was no previous version.)
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadingForUpdate = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloadingForUpdate) {
      return;
    }

    reloadingForUpdate = true;
    window.location.reload();
  });

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("service-worker.js")
      .then((registration) => {
        appState.offlineReady = true;
        renderStatus();

        // A Home Screen app resumed from the background doesn't reload, so it
        // would never check for updates. Check whenever it comes back.
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            registration.update().catch(() => {});
          }
        });
      })
      .catch(() => {
        renderStatus("Offline support could not be installed.");
      });
  });
}
