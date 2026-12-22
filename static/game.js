// ==================== CONFIGURATION ====================

const COLORS = ["RED", "GREEN", "YELLOW", "BLUE"];

const BPM = 130;
const FIRST_BEAT = 1000;

const DIFFICULTIES = {
    easy: {
        beatsPerNote: 4,
        hitWindow: 220
    },
    medium: {
        beatsPerNote: 2,
        hitWindow: 180
    },
    hard: {
        beatsPerNote: 1,
        hitWindow: 150
    }
};

const TRAVEL_TIME = 2000;
const HIT_POSITION = 85;


// ==================== HTML ELEMENTS ====================

const song = document.getElementById("song");

const difficultySelect =
    document.getElementById("difficulty");

const connectionStatus =
    document.getElementById("connection-status");

const startButton =
    document.getElementById("start-button");

const stopButton =
    document.getElementById("stop-button");

const feedback =
    document.getElementById("feedback");


// ==================== GAME STATE ====================

let score = 0;
let combo = 0;
let lives = 5;

let gameRunning = false;
let connected = false;
let starting = false;

let noteInterval = (60000 / BPM) * 4;
let hitWindow = 220;

let notes = [];

let nextHitTime = 0;
let animationId;
let roundId = 0;

let stateQueue = Promise.resolve();
let connectionGeneration = 0;

const flashTimers = {};


// ==================== DISPLAY ====================

function updateStats() {
    document.getElementById("score").textContent = score;
    document.getElementById("combo").textContent = combo;
    document.getElementById("lives").textContent = lives;
}

function updateConnectionStatus(status) {
    const wasConnected = connected;

    if (status !== connected) {
        connectionGeneration++;
    }

    connected = status;

    connectionStatus.textContent = connected
        ? "ESP32 connected"
        : "ESP32 disconnected";

    connectionStatus.className = connected
        ? "connected"
        : "disconnected";

    if (!connected && gameRunning) {
        endGame("ESP32 disconnected.");
    }

    if (connected && !wasConnected) {
        sendGameState("I");
    }

    startButton.disabled =
        !connected || gameRunning || starting;
}


// ==================== MUSIC ====================

function getSongTime() {
    return song.currentTime * 1000;
}


// ==================== START / END ====================

async function startGame() {
    if (!connected || gameRunning || starting) {
        return;
    }

    starting = true;

    startButton.disabled = true;
    difficultySelect.disabled = true;

    feedback.textContent = "Loading song...";

    clearNotes();

    // Apply selected difficulty
    const difficulty =
        DIFFICULTIES[difficultySelect.value];

    noteInterval =
        (60000 / BPM) * difficulty.beatsPerNote;

    hitWindow = difficulty.hitWindow;

    // Restart the song from the beginning
    try {
        song.currentTime = 0;
        await song.play();

    } catch (error) {
        console.error(error);

        starting = false;

        startButton.disabled = !connected;
        difficultySelect.disabled = false;

        feedback.textContent = "Unable to play the song.";
        return;
    }

    starting = false;

    if (!connected) {
        song.pause();

        difficultySelect.disabled = false;

        feedback.textContent = "ESP32 disconnected.";
        return;
    }

    score = 0;
    combo = 0;
    lives = 5;

    roundId++;
    gameRunning = true;

    updateStats();

    sendGameState("R");

    startButton.disabled = true;
    stopButton.disabled = false;

    feedback.textContent = "Get ready!";

    // Find the first playable beat
    nextHitTime = FIRST_BEAT;

    while (nextHitTime < TRAVEL_TIME) {
        nextHitTime += noteInterval;
    }

    animationId = requestAnimationFrame(gameLoop);
}

function endGame(message) {
    gameRunning = false;

    cancelAnimationFrame(animationId);

    song.pause();

    clearNotes();

    feedback.textContent = message;

    startButton.disabled = !connected;
    stopButton.disabled = true;

    difficultySelect.disabled = false;

    sendGameState("E");
}

function clearNotes() {
    for (const note of notes) {
        note.element.remove();
    }

    notes = [];
}


// ==================== NOTE GENERATION ====================

function spawnNote(hitTime) {
    const randomIndex =
        Math.floor(Math.random() * COLORS.length);

    const color = COLORS[randomIndex];

    const element = document.createElement("div");

    element.className = "note";
    element.style.top = "0%";

    document.getElementById(color).appendChild(element);

    notes.push({
        color: color,
        element: element,
        hitTime: hitTime
    });
}

function removeNote(note) {
    note.element.remove();

    notes = notes.filter(n => n !== note);
}


// ==================== ANIMATION ====================

function gameLoop() {
    if (!gameRunning) {
        return;
    }

    const now = getSongTime();

    const lastHitTime = Number.isFinite(song.duration)
        ? song.duration * 1000 - hitWindow
        : Infinity;

    // Generate notes before their expected hit time
    while (now >= nextHitTime - TRAVEL_TIME &&
           nextHitTime <= lastHitTime) {

        spawnNote(nextHitTime);

        nextHitTime += noteInterval;
    }

    // Move all existing notes
    for (const note of [...notes]) {

        const remainingTime = note.hitTime - now;

        const progress =
            1 - remainingTime / TRAVEL_TIME;

        const position = progress * HIT_POSITION;

        note.element.style.top = `${position}%`;

        // Note passed the hit window
        if (now > note.hitTime + hitWindow) {

            removeNote(note);

            missNote();

            if (!gameRunning) {
                return;
            }
        }
    }

    animationId = requestAnimationFrame(gameLoop);
}


// ==================== GAME LOGIC ====================

function hitNote() {
    score += 100;
    combo++;

    feedback.textContent = "HIT!";

    updateStats();

    sendGameState("H");
}

function missNote() {
    lives--;
    combo = 0;

    feedback.textContent = "MISS!";

    updateStats();

    if (lives <= 0) {
        endGame(`GAME OVER! Final score: ${score}`);
    } else {
        sendGameState("M");
    }
}


// ==================== BUTTON EVENTS ====================

function flashLane(color) {
    const lane = document.getElementById(color);

    if (!lane) {
        return;
    }

    lane.classList.add("active");

    clearTimeout(flashTimers[color]);

    flashTimers[color] = setTimeout(() => {
        lane.classList.remove("active");
    }, 200);
}

function handleButtonPress(color) {
    flashLane(color);

    if (!gameRunning) {
        return;
    }

    const now = getSongTime();

    const targetNote = notes.find(note =>
        Math.abs(note.hitTime - now) <= hitWindow
    );

    if (!targetNote) {
        feedback.textContent = "Wait for the hit zone!";
        return;
    }

    removeNote(targetNote);

    if (targetNote.color === color) {
        hitNote();
    } else {
        missNote();
    }
}


// ==================== FLASK COMMUNICATION ====================

function sendGameState(event) {
    if (!connected) {
        return;
    }

    const generation = connectionGeneration;

    const state = {
        score: score,
        combo: combo,
        lives: lives,
        event: event
    };

    stateQueue = stateQueue.then(async () => {

        if (!connected ||
            generation !== connectionGeneration) {
            return;
        }

        const response = await fetch("/api/game-state", {
            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(state)
        });

        if (!response.ok) {
            throw new Error("Game state transmission failed");
        }

    }).catch(error => {
        console.error(error);
    });
}

async function pollButtons() {
    const currentRound = roundId;

    try {
        const response = await fetch("/api/buttons", {
            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error("Server request failed");
        }

        const data = await response.json();

        updateConnectionStatus(data.connected);

        if (currentRound === roundId) {
            for (const color of data.buttons) {
                handleButtonPress(color);
            }
        }

    } catch (error) {
        console.error(error);

        updateConnectionStatus(false);

        connectionStatus.textContent =
            "Cannot reach Raspberry Pi";

    } finally {
        setTimeout(pollButtons, 50);
    }
}


// ==================== EVENT LISTENERS ====================

startButton.addEventListener("click", startGame);

stopButton.addEventListener("click", () => {
    endGame(`Game stopped. Score: ${score}`);
});

song.addEventListener("ended", () => {
    if (gameRunning) {
        endGame(`Song completed! Final score: ${score}`);
    }
});

song.addEventListener("error", () => {
    if (gameRunning) {
        endGame("Audio playback failed.");
    }
});

pollButtons();