const ANSWER_GUESS_INCLUSION_LIMIT = 350;
const EXACT_SHORTLIST_SIZE = 800;
const PARTITION_COUNT = 243;

let answerWords = [];
let guessWords = [];
let answerLetters = new Uint8Array();
let guessLetters = new Uint8Array();
let guessLetterMasks = new Uint32Array();
let guessIndexByWord = new Map();

function encodeWords(words) {
  const encoded = new Uint8Array(words.length * 5);

  for (let wordIndex = 0; wordIndex < words.length; wordIndex += 1) {
    const word = words[wordIndex];
    const offset = wordIndex * 5;

    for (let letterIndex = 0; letterIndex < 5; letterIndex += 1) {
      encoded[offset + letterIndex] = word.charCodeAt(letterIndex) - 97;
    }
  }

  return encoded;
}

function encodeWord(word) {
  const encoded = new Uint8Array(5);

  for (let index = 0; index < 5; index += 1) {
    encoded[index] = word.charCodeAt(index) - 97;
  }

  return encoded;
}

function buildGuessLetterMasks() {
  guessLetterMasks = new Uint32Array(guessWords.length);

  for (let guessIndex = 0; guessIndex < guessWords.length; guessIndex += 1) {
    const offset = guessIndex * 5;
    let mask = 0;

    for (let index = 0; index < 5; index += 1) {
      mask |= 1 << guessLetters[offset + index];
    }

    guessLetterMasks[guessIndex] = mask;
  }
}

function getFeedbackCode(answerSource, answerOffset, guessSource, guessOffset) {
  let correctMask = 0;

  for (let index = 0; index < 5; index += 1) {
    if (answerSource[answerOffset + index] === guessSource[guessOffset + index]) {
      correctMask |= 1 << index;
    }
  }

  let matchedMask = correctMask;
  let code = 0;

  for (let guessPosition = 0; guessPosition < 5; guessPosition += 1) {
    let state = 0;

    if (correctMask & (1 << guessPosition)) {
      state = 2;
    } else {
      const guessLetter = guessSource[guessOffset + guessPosition];

      for (let answerPosition = 0; answerPosition < 5; answerPosition += 1) {
        const positionMask = 1 << answerPosition;

        if (
          !(matchedMask & positionMask) &&
          answerSource[answerOffset + answerPosition] === guessLetter
        ) {
          matchedMask |= positionMask;
          state = 1;
          break;
        }
      }
    }

    code = code * 3 + state;
  }

  return code;
}

function encodeFeedback(feedback) {
  let code = 0;

  for (let index = 0; index < 5; index += 1) {
    const value = feedback[index] === "correct" ? 2 : feedback[index] === "present" ? 1 : 0;
    code = code * 3 + value;
  }

  return code;
}

function getPossibleAnswerIndices(clues) {
  if (!clues.length) {
    return Array.from({ length: answerWords.length }, (_, index) => index);
  }

  const encodedClues = clues.map((clue) => ({
    letters: encodeWord(clue.guess),
    feedbackCode: encodeFeedback(clue.feedback)
  }));
  const possible = [];

  for (let answerIndex = 0; answerIndex < answerWords.length; answerIndex += 1) {
    const answerOffset = answerIndex * 5;
    let matches = true;

    for (let clueIndex = 0; clueIndex < encodedClues.length; clueIndex += 1) {
      const clue = encodedClues[clueIndex];

      if (getFeedbackCode(answerLetters, answerOffset, clue.letters, 0) !== clue.feedbackCode) {
        matches = false;
        break;
      }
    }

    if (matches) {
      possible.push(answerIndex);
    }
  }

  return possible;
}

function getHardModeConstraints(clues) {
  const requiredPositions = new Int8Array(5);
  const forbiddenPositions = new Uint32Array(5);
  const minimumCounts = new Uint8Array(26);
  requiredPositions.fill(-1);

  for (let clueIndex = 0; clueIndex < clues.length; clueIndex += 1) {
    const clue = clues[clueIndex];
    const clueCounts = new Uint8Array(26);

    for (let index = 0; index < 5; index += 1) {
      const letter = clue.guess.charCodeAt(index) - 97;
      const state = clue.feedback[index];

      if (state === "correct") {
        if (requiredPositions[index] !== -1 && requiredPositions[index] !== letter) {
          requiredPositions[index] = -2;
        } else {
          requiredPositions[index] = letter;
        }
        clueCounts[letter] += 1;
      } else if (state === "present") {
        forbiddenPositions[index] |= 1 << letter;
        clueCounts[letter] += 1;
      }
    }

    for (let letter = 0; letter < 26; letter += 1) {
      minimumCounts[letter] = Math.max(minimumCounts[letter], clueCounts[letter]);
    }
  }

  return { requiredPositions, forbiddenPositions, minimumCounts };
}

function isValidHardModeGuess(guessIndex, constraints) {
  const offset = guessIndex * 5;

  for (let index = 0; index < 5; index += 1) {
    const letter = guessLetters[offset + index];
    const requiredLetter = constraints.requiredPositions[index];

    if (requiredLetter === -2 || (requiredLetter >= 0 && letter !== requiredLetter)) {
      return false;
    }

    if (constraints.forbiddenPositions[index] & (1 << letter)) {
      return false;
    }

  }

  for (let letter = 0; letter < 26; letter += 1) {
    const minimumCount = constraints.minimumCounts[letter];

    if (!minimumCount) {
      continue;
    }

    let actualCount = 0;

    for (let index = 0; index < 5; index += 1) {
      if (guessLetters[offset + index] === letter) {
        actualCount += 1;
      }
    }

    if (actualCount < minimumCount) {
      return false;
    }
  }

  return true;
}

function getEligibleGuessIndices(clues, hardMode) {
  if (!hardMode || !clues.length) {
    return Array.from({ length: guessWords.length }, (_, index) => index);
  }

  const constraints = getHardModeConstraints(clues);
  const eligible = [];

  for (let guessIndex = 0; guessIndex < guessWords.length; guessIndex += 1) {
    if (isValidHardModeGuess(guessIndex, constraints)) {
      eligible.push(guessIndex);
    }
  }

  return eligible;
}

function rankGuessesByHeuristic(eligibleGuesses, candidates) {
  const positionCounts = new Uint16Array(5 * 26);
  const letterCounts = new Uint16Array(26);
  const candidateWords = new Set();

  for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
    const answerIndex = candidates[candidateIndex];
    const offset = answerIndex * 5;
    let uniqueMask = 0;
    candidateWords.add(answerWords[answerIndex]);

    for (let index = 0; index < 5; index += 1) {
      const letter = answerLetters[offset + index];
      positionCounts[index * 26 + letter] += 1;
      uniqueMask |= 1 << letter;
    }

    for (let letter = 0; letter < 26; letter += 1) {
      if (uniqueMask & (1 << letter)) {
        letterCounts[letter] += 1;
      }
    }
  }

  const ranked = new Array(eligibleGuesses.length);

  for (let eligibleIndex = 0; eligibleIndex < eligibleGuesses.length; eligibleIndex += 1) {
    const guessIndex = eligibleGuesses[eligibleIndex];
    const offset = guessIndex * 5;
    let score = candidateWords.has(guessWords[guessIndex]) ? 0.5 : 0;
    let mask = guessLetterMasks[guessIndex];

    for (let index = 0; index < 5; index += 1) {
      score += positionCounts[index * 26 + guessLetters[offset + index]] * 1.4;
    }

    while (mask) {
      const lowestBit = mask & -mask;
      const letter = 31 - Math.clz32(lowestBit);
      score += letterCounts[letter];
      mask ^= lowestBit;
    }

    ranked[eligibleIndex] = { guessIndex, score };
  }

  ranked.sort((left, right) => {
    return right.score - left.score || guessWords[left.guessIndex].localeCompare(guessWords[right.guessIndex]);
  });

  return ranked;
}

function getExactShortlist(rankedGuesses, candidates) {
  const shortlist = [];
  const included = new Set();
  const limit = Math.min(EXACT_SHORTLIST_SIZE, rankedGuesses.length);

  for (let index = 0; index < limit; index += 1) {
    const guessIndex = rankedGuesses[index].guessIndex;
    shortlist.push(guessIndex);
    included.add(guessIndex);
  }

  if (candidates.length <= ANSWER_GUESS_INCLUSION_LIMIT) {
    for (let index = 0; index < candidates.length; index += 1) {
      const guessIndex = guessIndexByWord.get(answerWords[candidates[index]]);

      if (guessIndex !== undefined && !included.has(guessIndex)) {
        shortlist.push(guessIndex);
        included.add(guessIndex);
      }
    }
  }

  return shortlist;
}

function getBestExactGuess(guessesToScore, candidates) {
  const buckets = new Uint16Array(PARTITION_COUNT);
  const candidateWords = new Set(candidates.map((index) => answerWords[index]));
  const rankedGuesses = [];

  for (let poolIndex = 0; poolIndex < guessesToScore.length; poolIndex += 1) {
    const guessIndex = guessesToScore[poolIndex];
    const guessOffset = guessIndex * 5;
    buckets.fill(0);

    for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
      const answerOffset = candidates[candidateIndex] * 5;
      buckets[getFeedbackCode(answerLetters, answerOffset, guessLetters, guessOffset)] += 1;
    }

    let informationCost = 0;
    let expectedRemainingScore = 0;
    let worstBucketSize = 0;

    for (let bucketIndex = 0; bucketIndex < PARTITION_COUNT; bucketIndex += 1) {
      const bucketSize = buckets[bucketIndex];
      if (bucketSize > 1) {
        informationCost += bucketSize * Math.log2(bucketSize);
      }
      expectedRemainingScore += bucketSize * bucketSize;
      worstBucketSize = Math.max(worstBucketSize, bucketSize);
    }

    const word = guessWords[guessIndex];
    rankedGuesses.push({
      word,
      informationCost,
      expectedRemainingScore,
      worstBucketSize,
      isPossibleAnswer: candidateWords.has(word)
    });
  }

  rankedGuesses.sort((left, right) => {
    return left.informationCost - right.informationCost ||
      left.worstBucketSize - right.worstBucketSize ||
      left.expectedRemainingScore - right.expectedRemainingScore ||
      Number(right.isPossibleAnswer) - Number(left.isPossibleAnswer) ||
      left.word.localeCompare(right.word);
  });

  return rankedGuesses.slice(0, 3).map(({ word, informationCost, worstBucketSize }) => ({
    word,
    information: candidates.length
      ? Math.log2(candidates.length) - informationCost / candidates.length
      : 0,
    worstCase: worstBucketSize
  }));
}

const MAX_GUESSES = 6;
const ALL_GREEN = PARTITION_COUNT - 1;
// In Hard Mode the lookahead starts from the second guess, because that's
// where traps like _OWER get locked in, whatever the opening word was.
const HARD_LOOKAHEAD_LIMIT = 400;
// Normal Mode can always escape a trap with a free guess: it lost no games in
// testing without the lookahead, and the search over all 12,930 guesses is
// slow, so Normal Mode keeps the plain information ranking.
const NORMAL_LOOKAHEAD_LIMIT = 0;
// How many of the most informative guesses to play out at each step. Big
// positions get a narrower first step to stay fast.
const LOOKAHEAD_TOP_BEAM = 24;
const LOOKAHEAD_TOP_BEAM_LARGE = 10;
const LOOKAHEAD_BEAM = 8;

function decodeFeedback(code) {
  const feedback = new Array(5);

  for (let index = 4; index >= 0; index -= 1) {
    const value = code % 3;
    feedback[index] = value === 2 ? "correct" : value === 1 ? "present" : "absent";
    code = Math.floor(code / 3);
  }

  return feedback;
}

function partitionCandidates(guessIndex, candidates) {
  const buckets = new Map();
  const guessOffset = guessIndex * 5;

  for (let index = 0; index < candidates.length; index += 1) {
    const answerIndex = candidates[index];
    const code = getFeedbackCode(answerLetters, answerIndex * 5, guessLetters, guessOffset);
    const bucket = buckets.get(code);

    if (bucket) {
      bucket.push(answerIndex);
    } else {
      buckets.set(code, [answerIndex]);
    }
  }

  return buckets;
}

function getInformationCost(guessIndex, candidates, counts) {
  counts.fill(0);
  const guessOffset = guessIndex * 5;

  for (let index = 0; index < candidates.length; index += 1) {
    counts[getFeedbackCode(answerLetters, candidates[index] * 5, guessLetters, guessOffset)] += 1;
  }

  let cost = 0;

  for (let code = 0; code < PARTITION_COUNT; code += 1) {
    const size = counts[code];

    if (size > 1) {
      cost += size * Math.log2(size);
    }
  }

  return cost;
}

// The guesses worth playing out: the most informative ones, plus the most
// informative possible answers (which can also win on the spot).
function getLookaheadBeam(candidates, eligibleGuesses, beamSize) {
  const counts = new Uint16Array(PARTITION_COUNT);
  const candidateSet = new Set(candidates.map((index) => guessIndexByWord.get(answerWords[index])));
  const scored = eligibleGuesses.map((guessIndex) => ({
    guessIndex,
    cost: getInformationCost(guessIndex, candidates, counts),
    isCandidate: candidateSet.has(guessIndex)
  }));

  scored.sort((left, right) => {
    return left.cost - right.cost || Number(right.isCandidate) - Number(left.isCandidate);
  });

  const beam = scored.slice(0, beamSize);
  const answerGuesses = scored.filter((entry) => entry.isCandidate).slice(0, Math.ceil(beamSize / 2));

  answerGuesses.forEach((entry) => {
    if (!beam.includes(entry)) {
      beam.push(entry);
    }
  });

  return beam.map((entry) => entry.guessIndex);
}

function filterEligibleForClue(eligibleGuesses, guessIndex, code, memo) {
  const key = `e|${eligibleGuesses.length}|${guessIndex}|${code}`;
  const cached = memo.get(key);

  if (cached) {
    return cached;
  }

  const constraints = getHardModeConstraints([
    { guess: guessWords[guessIndex], feedback: decodeFeedback(code) }
  ]);
  const filtered = eligibleGuesses.filter((index) => isValidHardModeGuess(index, constraints));
  memo.set(key, filtered);
  return filtered;
}

// Plays a guess out to the end. Returns how many of the candidates it could
// lose, and the total guesses it needs across all of them (counting this one).
function evaluateGuess(guessIndex, candidates, eligibleGuesses, guessesLeft, hardMode, memo, cutoff) {
  let losses = 0;
  let totalGuesses = 0;

  for (const [code, bucket] of partitionCandidates(guessIndex, candidates)) {
    if (code === ALL_GREEN) {
      totalGuesses += 1;
      continue;
    }

    const nextEligible = hardMode ? filterEligibleForClue(eligibleGuesses, guessIndex, code, memo) : eligibleGuesses;
    const result = solvePosition(bucket, nextEligible, guessesLeft - 1, hardMode, memo);
    losses += result.losses;
    totalGuesses += result.totalGuesses + bucket.length;

    if (cutoff && (losses > cutoff.losses || (losses === cutoff.losses && totalGuesses >= cutoff.totalGuesses))) {
      return null;
    }
  }

  return { losses, totalGuesses };
}

// The best this position can do with the guesses left: fewest possible losses
// first, then fewest guesses on average.
function solvePosition(candidates, eligibleGuesses, guessesLeft, hardMode, memo) {
  const count = candidates.length;

  if (guessesLeft <= 0) {
    return { losses: count, totalGuesses: 0 };
  }

  if (count === 1) {
    return { losses: 0, totalGuesses: 1 };
  }

  if (guessesLeft === 1) {
    return { losses: count - 1, totalGuesses: 1 };
  }

  if (count === 2) {
    return { losses: 0, totalGuesses: 3 };
  }

  const key = `${guessesLeft}|${eligibleGuesses.length}|${candidates.join(",")}`;
  const cached = memo.get(key);

  if (cached) {
    return cached;
  }

  let best = null;

  for (const guessIndex of getLookaheadBeam(candidates, eligibleGuesses, LOOKAHEAD_BEAM)) {
    const result = evaluateGuess(guessIndex, candidates, eligibleGuesses, guessesLeft, hardMode, memo, best);

    if (result) {
      best = result;
    }

    if (best && best.losses === 0 && best.totalGuesses === 2 * count - 1) {
      break;
    }
  }

  memo.set(key, best);
  return best;
}

function getPartitionStats(guessIndex, candidates) {
  const counts = new Uint16Array(PARTITION_COUNT);
  const cost = getInformationCost(guessIndex, candidates, counts);
  let worstCase = 0;

  for (let code = 0; code < PARTITION_COUNT; code += 1) {
    worstCase = Math.max(worstCase, counts[code]);
  }

  return {
    information: Math.log2(candidates.length) - cost / candidates.length,
    worstCase
  };
}

function getLookaheadGuesses(candidates, eligibleGuesses, guessesLeft, hardMode) {
  const memo = new Map();
  const ranked = [];

  const beamSize = candidates.length > 60 ? LOOKAHEAD_TOP_BEAM_LARGE : LOOKAHEAD_TOP_BEAM;

  for (const guessIndex of getLookaheadBeam(candidates, eligibleGuesses, beamSize)) {
    const result = evaluateGuess(guessIndex, candidates, eligibleGuesses, guessesLeft, hardMode, memo, null);
    ranked.push({ guessIndex, ...result });
  }

  ranked.sort((left, right) => {
    return left.losses - right.losses ||
      left.totalGuesses - right.totalGuesses ||
      guessWords[left.guessIndex].localeCompare(guessWords[right.guessIndex]);
  });

  return ranked.slice(0, 3).map(({ guessIndex, losses }) => ({
    word: guessWords[guessIndex],
    ...getPartitionStats(guessIndex, candidates),
    losses
  }));
}

function getBestGuess(candidates, eligibleGuesses, options = {}) {
  if (!candidates.length || !eligibleGuesses.length) {
    return [];
  }

  if (candidates.length === 1) {
    const answer = answerWords[candidates[0]];
    const guessIndex = guessIndexByWord.get(answer);

    if (guessIndex !== undefined && eligibleGuesses.includes(guessIndex)) {
      return [{ word: answer, information: 0, worstCase: 1 }];
    }
  }

  if (candidates.length <= 2) {
    const eligibleSet = new Set(eligibleGuesses);
    const candidateGuesses = candidates
      .map((answerIndex) => guessIndexByWord.get(answerWords[answerIndex]))
      .filter((guessIndex) => guessIndex !== undefined && eligibleSet.has(guessIndex));

    if (candidateGuesses.length) {
      return getBestExactGuess(candidateGuesses, candidates);
    }
  }

  // With few answers left, look ahead through the remaining guesses so the
  // pick never walks into a trap it can't finish in time.
  const guessesLeft = options.guessesLeft ?? MAX_GUESSES;
  const lookaheadLimit = options.hardMode ? HARD_LOOKAHEAD_LIMIT : NORMAL_LOOKAHEAD_LIMIT;
  if (candidates.length <= lookaheadLimit && guessesLeft >= 2) {
    return getLookaheadGuesses(candidates, eligibleGuesses, guessesLeft, Boolean(options.hardMode));
  }

  // The opening position is the only one big enough to need the heuristic
  // shortlist (and the shortlist already finds its best word). After the first
  // clue, score every eligible guess exactly: the shortlist misses the true best
  // guess in about 4 of 10 positions, which costs about 0.06 guesses per game.
  if (candidates.length < answerWords.length) {
    return getBestExactGuess(eligibleGuesses, candidates);
  }

  const rankedGuesses = rankGuessesByHeuristic(eligibleGuesses, candidates);
  return getBestExactGuess(getExactShortlist(rankedGuesses, candidates), candidates);
}

function initialize(data) {
  answerWords = data.answers;
  guessWords = data.guesses;
  answerLetters = encodeWords(answerWords);
  guessLetters = encodeWords(guessWords);
  guessIndexByWord = new Map(guessWords.map((word, index) => [word, index]));
  buildGuessLetterMasks();
  self.postMessage({ type: "ready" });
}

function suggest(data) {
  const startedAt = performance.now();
  const candidates = getPossibleAnswerIndices(data.clues);
  const eligibleGuesses = getEligibleGuessIndices(data.clues, data.hardMode);
  const suggestions = getBestGuess(candidates, eligibleGuesses, {
    hardMode: data.hardMode,
    guessesLeft: MAX_GUESSES - data.clues.length
  });

  self.postMessage({
    type: "suggestion",
    requestId: data.requestId,
    bestGuess: suggestions.length ? suggestions[0].word : "",
    suggestions,
    possibleCount: candidates.length,
    answerPreview: candidates.slice(0, 50).map((index) => answerWords[index]),
    durationMs: performance.now() - startedAt
  });
}

self.addEventListener("message", (event) => {
  if (event.data.type === "initialize") {
    initialize(event.data);
  } else if (event.data.type === "suggest") {
    suggest(event.data);
  }
});
