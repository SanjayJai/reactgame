import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import { get, onValue, ref, runTransaction, set } from "firebase/database";

import { auth, database, ensureAnonymousUser, isFirebaseConfigured } from "@/lib/firebase";
import { cn } from "@/utils/cn";



type RoomStatus = "waiting" | "playing" | "finished";
type GuessResult = "Too low" | "Too high" | "Correct";
console.log(import.meta.env);
type RoomPlayer = {
  name: string;
  attemptsUsed: number;
  joinedAt: number;
};

type GuessEntry = {
  playerId: string;
  playerName: string;
  value: number;
  result: GuessResult;
  attemptNumber: number;
  createdAt: number;
};

type RoomRecord = {
  hostId: string;
  status: RoomStatus;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  secretNumber: number | null;
  maxSecretValue: number;
  maxAttempts: number;
  currentTurnPlayerId: string | null;
  winnerId: string | null;
  winnerName: string | null;
  playerOrder: string[] | Record<string, string>;
  players: Record<string, RoomPlayer>;
  guesses?: Record<string, GuessEntry>;
};

type RoomState = RoomRecord & {
  code: string;
};

type PlayerView = RoomPlayer & {
  id: string;
  remainingAttempts: number;
};

const DEFAULT_MAX_ATTEMPTS = 7;
const DEFAULT_MAX_SECRET_VALUE = 100;
const MIN_SECRET_VALUE = 10;
const MAX_SECRET_VALUE = 1000;
const MIN_ATTEMPTS = 1;
const MAX_ATTEMPTS = 50;
const NAME_STORAGE_KEY = "guess-grid-name";
const ROOM_STORAGE_KEY = "guess-grid-room";

export function App() {
  const [displayName, setDisplayName] = useState(() => window.localStorage.getItem(NAME_STORAGE_KEY) ?? "");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [activeRoomCode, setActiveRoomCode] = useState(() => window.localStorage.getItem(ROOM_STORAGE_KEY) ?? "");
  const [guessInput, setGuessInput] = useState("");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [userId, setUserId] = useState<string | null>(auth?.currentUser?.uid ?? null);
  const [authLoading, setAuthLoading] = useState(isFirebaseConfigured);
  const [roomLoading, setRoomLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<"create" | "join" | "start" | "guess" | "leave" | "settings" | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [maxSecretValueDraft, setMaxSecretValueDraft] = useState(DEFAULT_MAX_SECRET_VALUE);
  const [maxAttemptsDraft, setMaxAttemptsDraft] = useState(DEFAULT_MAX_ATTEMPTS);
  const [winnerPopup, setWinnerPopup] = useState<string | null>(null);

  useEffect(() => {
    if (!displayName.trim()) {
      window.localStorage.removeItem(NAME_STORAGE_KEY);
      return;
    }

    window.localStorage.setItem(NAME_STORAGE_KEY, displayName.trim());
  }, [displayName]);

  useEffect(() => {
    if (!activeRoomCode) {
      window.localStorage.removeItem(ROOM_STORAGE_KEY);
      return;
    }

    window.localStorage.setItem(ROOM_STORAGE_KEY, activeRoomCode);
  }, [activeRoomCode]);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthLoading(false);
      return;
    }

    let cancelled = false;

    ensureAnonymousUser()
      .then((user) => {
        if (!cancelled) {
          setUserId(user?.uid ?? null);
          setAuthLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMessage("Anonymous sign-in failed. Check your Firebase Authentication setup.");
          setAuthLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!database || !activeRoomCode) {
      setRoom(null);
      setRoomLoading(false);
      return;
    }

    setRoomLoading(true);
    const roomRef = ref(database, `rooms/${activeRoomCode}`);

const unsubscribe = onValue(roomRef, (snapshot) => {
  setRoomLoading(false);

  if (!snapshot.exists()) {
    setRoom(null);
    setActiveRoomCode("");
    setErrorMessage("Room was deleted.");
    return;
  }

  const data = snapshot.val();

  const roomData: RoomState = {
    code: activeRoomCode,
    ...(data as RoomRecord),
    maxSecretValue: data.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE,
    maxAttempts: data.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    currentTurnPlayerId: data.currentTurnPlayerId ?? null,
    secretNumber: data.secretNumber ?? null,
    winnerId: data.winnerId ?? null,
    winnerName: data.winnerName ?? null,
  };

  setRoom(roomData);
});

    return () => {
      unsubscribe();
    };
  }, [activeRoomCode]);

  useEffect(() => {
    setMaxSecretValueDraft(room?.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE);
    setMaxAttemptsDraft(room?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  }, [room?.maxSecretValue, room?.maxAttempts]);

  useEffect(() => {
    if (room?.status === "finished" && room.winnerName) {
      setWinnerPopup(room.winnerName);
      const timer = window.setTimeout(() => setWinnerPopup(null), 2600);
      return () => window.clearTimeout(timer);
    }

    setWinnerPopup(null);
  }, [room?.status, room?.winnerName]);

  const players = useMemo(() => {
    if (!room?.players) {
      return [] as PlayerView[];
    }

    const order = normalizePlayerOrder(room.playerOrder);
    const limit = room?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

    return order
      .map((id) => {
        const player = room.players[id];

        if (!player) {
          return null;
        }

        return {
          id,
          ...player,
          remainingAttempts: Math.max(limit - player.attemptsUsed, 0),
        };
      })
      .filter((player): player is PlayerView => Boolean(player));
  }, [room]);

  const guesses = useMemo(() => {
    if (!room?.guesses) {
      return [] as Array<GuessEntry & { id: string }>;
    }

    return Object.entries(room.guesses)
      .map(([id, guess]) => ({ id, ...guess }))
      .sort((first, second) => second.createdAt - first.createdAt);
  }, [room]);

  const currentPlayer = userId && room?.players?.[userId] ? room.players[userId] : null;
  const isHost = Boolean(room && userId && room.hostId === userId);
  const isMyTurn = Boolean(room && userId && room.currentTurnPlayerId === userId);
  const canStartGame = Boolean(isHost && room?.status === "waiting" && players.length >= 2);

  const statusHeadline =
    room?.status === "waiting"
      ? "Lobby open"
      : room?.status === "playing"
        ? isMyTurn
          ? "Your turn to guess"
          : `${room?.players?.[room?.currentTurnPlayerId ?? ""]?.name ?? "Another player"} is up`
        : room?.winnerName
          ? `${room.winnerName} cracked the code`
          : "No one found the number";

  const statusDescription =
    room?.status === "waiting"
      ? "Invite players with the room code and let the host start once everyone is in."
      : room?.status === "playing"
        ? `Take turns guessing the hidden number between 1 and ${room?.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE}. Each player gets ${room?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS} attempts.`
        : room?.winnerName
          ? `The secret number was ${room.secretNumber}. Everyone else got locked out.`
          : `All attempts are gone. The secret number was ${room?.secretNumber ?? "hidden"}.`;

  const myLatestGuess = guesses.find((entry) => entry.playerId === userId);
  const maxAttempts = room?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const secretRangeUpper = room?.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE;

  async function updateRoomSettings(nextSettings: Partial<Pick<RoomRecord, "maxSecretValue" | "maxAttempts">>) {
    if (!database || !room || !userId) {
      return;
    }

    setBusyAction("settings");
    setErrorMessage("");

    try {
      const roomRef = ref(database, `rooms/${room.code}`);
      let rejectionReason = "";

      const result = await runTransaction(roomRef, (current) => {
        const roomData = current as RoomRecord | null;

        if (!roomData) {
          rejectionReason = "Room not found.";
          return undefined;
        }

        if (roomData.hostId !== userId) {
          rejectionReason = "Only the host can update the settings.";
          return undefined;
        }

        if (roomData.status !== "waiting") {
          rejectionReason = "Settings are locked after the round starts.";
          return undefined;
        }

        const mergedMaxSecretValue = nextSettings.maxSecretValue ?? roomData.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE;
        const mergedMaxAttempts = nextSettings.maxAttempts ?? roomData.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

        return {
          ...roomData,
          ...nextSettings,
          maxSecretValue: mergedMaxSecretValue,
          maxAttempts: mergedMaxAttempts,
          currentTurnPlayerId: roomData.currentTurnPlayerId ?? null,
          winnerId: roomData.winnerId ?? null,
          winnerName: roomData.winnerName ?? null,
        } satisfies RoomRecord;
      });

      if (!result.committed && rejectionReason) {
        throw new Error(rejectionReason);
      }
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Could not update room settings."));
    } finally {
      setBusyAction(null);
    }
  }

  const commitSecretRange = (value?: number) => {
    const safeValue = clampNumber(value ?? maxSecretValueDraft, MIN_SECRET_VALUE, MAX_SECRET_VALUE);
    setMaxSecretValueDraft(safeValue);

    if (room && safeValue !== room.maxSecretValue) {
      void updateRoomSettings({ maxSecretValue: safeValue });
    }
  };

  const commitMaxAttempts = (value?: number) => {
    const safeValue = clampNumber(value ?? maxAttemptsDraft, MIN_ATTEMPTS, MAX_ATTEMPTS);
    setMaxAttemptsDraft(safeValue);

    if (room && safeValue !== room.maxAttempts) {
      void updateRoomSettings({ maxAttempts: safeValue });
    }
  };

async function createRoom() {
  const cleanName = sanitizeName(displayName);

  if (!cleanName) {
    setErrorMessage("Choose a player name before creating a room.");
    return;
  }

  if (!database) {
    setErrorMessage("Firebase database not connected.");
    return;
  }

  setBusyAction("create");
  setErrorMessage("");

  try {
    const user = await ensureAnonymousUser();
    const uid = user?.uid;

    if (!uid) throw new Error("User not authenticated");

    for (let attempt = 0; attempt < 6; attempt++) {
      const roomCode = generateRoomCode();
      const roomRef = ref(database, `rooms/${roomCode}`);

      const snapshot = await get(roomRef);
      if (snapshot.exists()) continue;

      const roomData: RoomRecord = {
        hostId: uid,
        status: "waiting",
        createdAt: Date.now(),
        maxSecretValue: DEFAULT_MAX_SECRET_VALUE,
        maxAttempts: DEFAULT_MAX_ATTEMPTS,
        secretNumber: null,
        currentTurnPlayerId: null,
        winnerId: null,
        winnerName: null,
        playerOrder: [uid],
        players: {
          [uid]: {
            name: cleanName,
            attemptsUsed: 0,
            joinedAt: Date.now(),
          },
        },
        guesses: {},
      };

      await set(roomRef, roomData);

      setActiveRoomCode(roomCode);
      setRoomCodeInput(roomCode);

      return;
    }

    throw new Error("Could not generate room code.");
  } catch (error) {
    setErrorMessage(getErrorMessage(error, "Unable to create room."));
  } finally {
    setBusyAction(null);
  }
}

async function joinRoom() {
  const cleanName = sanitizeName(displayName);
  const cleanCode = roomCodeInput.trim().toUpperCase();

  if (!cleanName) {
    setErrorMessage("Enter player name.");
    return;
  }

  if (!cleanCode) {
    setErrorMessage("Enter room code.");
    return;
  }

  if (!database) {
    setErrorMessage("Firebase not connected.");
    return;
  }

  setBusyAction("join");
  setErrorMessage("");

  try {
    const user = await ensureAnonymousUser();
    const uid = user?.uid;

    if (!uid) throw new Error("User not authenticated");

    const roomRef = ref(database, `rooms/${cleanCode}`);
    const snapshot = await get(roomRef);

    if (!snapshot.exists()) {
      throw new Error("Room not found.");
    }

    const roomData = snapshot.val();

    if (roomData.status !== "waiting") {
      throw new Error("Game already started.");
    }

    await runTransaction(roomRef, (current) => {
      if (!current) return current;

      const players = current.players || {};

      players[uid] = {
        name: cleanName,
        attemptsUsed: 0,
        joinedAt: Date.now(),
      };

      const order = normalizePlayerOrder(current.playerOrder);

      if (!order.includes(uid)) {
        order.push(uid);
      }

      return {
        ...current,
        players,
        playerOrder: order,
        maxSecretValue: current.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE,
        maxAttempts: current.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
        currentTurnPlayerId: current.currentTurnPlayerId ?? null,
      };
    });

    setActiveRoomCode(cleanCode);
  } catch (error) {
    setErrorMessage(getErrorMessage(error, "Could not join room."));
  } finally {
    setBusyAction(null);
  }
}
  async function startGame() {
    if (!database || !room || !userId) {
      return;
    }

    setBusyAction("start");
    setErrorMessage("");

    try {
      const roomRef = ref(database, `rooms/${room.code}`);
      let rejectionReason = "";

      const result = await runTransaction(roomRef, (current) => {
        const roomData = current as RoomRecord | null;

        if (!roomData) {
          rejectionReason = "Room not found.";
          return undefined;
        }

        if (roomData.hostId !== userId) {
          rejectionReason = "Only the host can start the game.";
          return undefined;
        }

        const order = normalizePlayerOrder(roomData.playerOrder).filter((id) => roomData.players?.[id]);

        if (order.length < 2) {
          rejectionReason = "At least two players are needed to start.";
          return undefined;
        }

        const resetPlayers = Object.fromEntries(
          Object.entries(roomData.players ?? {}).map(([id, player]) => [id, { ...player, attemptsUsed: 0 }]),
        );
        const maxSecretValue = roomData.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE;

        return {
          ...roomData,
          maxSecretValue,
          maxAttempts: roomData.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
          status: "playing",
          secretNumber: randomSecretNumber(maxSecretValue),
          currentTurnPlayerId: order[0] ?? null,
          winnerId: null,
          winnerName: null,
          startedAt: Date.now(),
          endedAt: null,
          playerOrder: order,
          players: resetPlayers,
          guesses: {},
        } satisfies RoomRecord;
      });

      if (!result.committed) {
        throw new Error(rejectionReason || "The game could not start.");
      }
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "The game could not start."));
    } finally {
      setBusyAction(null);
    }
  }

  async function submitGuess() {
    if (!database || !room || !userId) {
      return;
    }

    const guessValue = Number(guessInput);
    const upperBound = room.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE;

    if (!Number.isInteger(guessValue) || guessValue < 1 || guessValue > upperBound) {
      setErrorMessage(`Enter a whole number from 1 to ${upperBound}.`);
      return;
    }

    setBusyAction("guess");
    setErrorMessage("");

    try {
      const roomRef = ref(database, `rooms/${room.code}`);
      let rejectionReason = "";

      const result = await runTransaction(roomRef, (current) => {
        const roomData = current as RoomRecord | null;

        if (!roomData || roomData.status !== "playing" || roomData.secretNumber === null) {
          rejectionReason = "This game is not active anymore.";
          return undefined;
        }

        if (roomData.currentTurnPlayerId !== userId) {
          rejectionReason = "Wait for your turn before guessing.";
          return undefined;
        }

        const player = roomData.players?.[userId];

        if (!player) {
          rejectionReason = "You are no longer in this room.";
          return undefined;
        }

        const attemptsLimit = roomData.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

        if (player.attemptsUsed >= attemptsLimit) {
          rejectionReason = "You have no attempts remaining.";
          return undefined;
        }

        const attemptNumber = player.attemptsUsed + 1;
        const guessResult: GuessResult =
          guessValue === roomData.secretNumber ? "Correct" : guessValue < roomData.secretNumber ? "Too low" : "Too high";
        const playersMap = {
          ...(roomData.players ?? {}),
          [userId]: {
            ...player,
            attemptsUsed: attemptNumber,
          },
        };
        const order = normalizePlayerOrder(roomData.playerOrder).filter((id) => playersMap[id]);
        const guessId = `guess-${Date.now()}-${userId.slice(0, 6)}-${attemptNumber}`;
        const nextState: RoomRecord = {
          ...roomData,
          maxSecretValue: roomData.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE,
          maxAttempts: attemptsLimit,
          currentTurnPlayerId: roomData.currentTurnPlayerId ?? null,
          playerOrder: order,
          players: playersMap,
          guesses: {
            ...(roomData.guesses ?? {}),
            [guessId]: {
              playerId: userId,
              playerName: player.name,
              value: guessValue,
              result: guessResult,
              attemptNumber,
              createdAt: Date.now(),
            },
          },
        };

        if (guessResult === "Correct") {
          nextState.status = "finished";
          nextState.winnerId = userId;
          nextState.winnerName = player.name;
          nextState.endedAt = Date.now();
          nextState.currentTurnPlayerId = null;
          return nextState;
        }

        const nextPlayerId = getNextEligiblePlayer(order, playersMap, userId, attemptsLimit);

        if (!nextPlayerId) {
          nextState.status = "finished";
          nextState.winnerId = null;
          nextState.winnerName = null;
          nextState.endedAt = Date.now();
          nextState.currentTurnPlayerId = null;
          return nextState;
        }

        nextState.currentTurnPlayerId = nextPlayerId;
        return nextState;
      });

      if (!result.committed) {
        throw new Error(rejectionReason || "That guess did not go through.");
      }

      setGuessInput("");
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "That guess did not go through."));
    } finally {
      setBusyAction(null);
    }
  }

  async function leaveRoom() {
    if (!database || !room || !userId) {
      setActiveRoomCode("");
      setRoom(null);
      return;
    }

    setBusyAction("leave");
    setErrorMessage("");

    try {
      const roomRef = ref(database, `rooms/${room.code}`);

      await runTransaction(roomRef, (current) => {
        const roomData = current as RoomRecord | null;

        if (!roomData?.players?.[userId]) {
          return current;
        }

        const playersMap = { ...(roomData.players ?? {}) };
        delete playersMap[userId];

        const order = normalizePlayerOrder(roomData.playerOrder).filter((id) => id !== userId && playersMap[id]);
        const attemptsLimit = roomData.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

        if (order.length === 0) {
          return null;
        }

        const nextHostId = roomData.hostId === userId ? order[0] : roomData.hostId;
        let nextTurnPlayerId = roomData.currentTurnPlayerId ?? null;
        let nextStatus = roomData.status;
        let winnerId = roomData.winnerId;
        let winnerName = roomData.winnerName;
        let endedAt = roomData.endedAt;

        if (roomData.currentTurnPlayerId === userId && roomData.status === "playing") {
          nextTurnPlayerId = getNextEligiblePlayer(order, playersMap, undefined, attemptsLimit);

          if (!nextTurnPlayerId) {
            nextStatus = "finished";
            endedAt = Date.now();
          }
        }

        if (roomData.winnerId === userId) {
          winnerId = null;
          winnerName = null;
        }

        return {
          ...roomData,
          maxSecretValue: roomData.maxSecretValue ?? DEFAULT_MAX_SECRET_VALUE,
          maxAttempts: attemptsLimit,
          hostId: nextHostId,
          currentTurnPlayerId: nextTurnPlayerId ?? null,
          status: nextStatus,
          winnerId,
          winnerName,
          endedAt,
          playerOrder: order,
          players: playersMap,
        } satisfies RoomRecord;
      });

      setActiveRoomCode("");
      setRoom(null);
      setGuessInput("");
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Could not leave the room."));
    } finally {
      setBusyAction(null);
    }
  }

  async function copyRoomCode() {
    if (!room?.code) {
      return;
    }

    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setErrorMessage("Copy failed. Share the room code manually.");
    }
  }

  const screenKey = !activeRoomCode || !room ? "home" : room.status;

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050816] text-white">
      <BackgroundScene />

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 py-6 sm:px-8 lg:px-10">
        <header className="flex items-center justify-between border-b border-white/10 pb-5">
          <div>
            <p className="text-xs uppercase tracking-[0.35em] text-cyan-300/80">Firebase party lobby</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-[0.18em] text-white sm:text-3xl">GUESS//GRID</h1>
          </div>

          <div className="text-right text-sm text-slate-300">
            <p>{userId ? "Anonymous session ready" : "Waiting for sign-in"}</p>
            <p className="text-slate-500">Realtime Database synchronized turns</p>
          </div>
        </header>

        <main className="flex flex-1 items-center py-8 sm:py-10">
          {!isFirebaseConfigured ? (
            <SetupScreen />
          ) : authLoading ? (
            <CenteredStatus title="Connecting to Firebase" description="Starting an anonymous session for your multiplayer lobby." />
          ) : activeRoomCode && roomLoading && !room ? (
            <CenteredStatus title="Syncing room" description="Pulling the latest room state from Firebase Realtime Database." />
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={screenKey}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -18 }}
                transition={{ duration: 0.32, ease: "easeOut" }}
                className="w-full"
              >
                {!activeRoomCode || !room ? (
                  <HomeScreen
                    displayName={displayName}
                    errorMessage={errorMessage}
                    roomCodeInput={roomCodeInput}
                    busyAction={busyAction}
                    onDisplayNameChange={setDisplayName}
                    onRoomCodeInputChange={(value) => setRoomCodeInput(value.toUpperCase())}
                    onCreateRoom={createRoom}
                    onJoinRoom={joinRoom}
                  />
                ) : (
                  <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:gap-10">
                    <section className="space-y-8">
                      <motion.div
                        initial={{ opacity: 0, scale: 0.97 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.4, delay: 0.05 }}
                        className="relative overflow-hidden rounded-[2rem] border border-white/12 bg-white/6 p-6 backdrop-blur-xl sm:p-8"
                      >
                        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/80 to-transparent" />
                        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
                          <div className="max-w-2xl space-y-4">
                            <p className="text-xs uppercase tracking-[0.35em] text-cyan-300/80">Room {room.code}</p>
                            <div className="space-y-3">
                              <h2 className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">{statusHeadline}</h2>
                              <p className="max-w-xl text-base leading-7 text-slate-300 sm:text-lg">{statusDescription}</p>
                            </div>
                          </div>

                          <motion.div
                            animate={{ y: [0, -10, 0] }}
                            transition={{ duration: 6, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
                            className="text-right"
                          >
                            <div className="text-xs uppercase tracking-[0.3em] text-slate-400">Secret range</div>
                            <div className="mt-2 text-7xl font-semibold leading-none text-white/90">1-{secretRangeUpper}</div>
                          </motion.div>
                        </div>

                        <div className="mt-8 flex flex-col gap-4 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
                            <span>Players {players.length}</span>
                            <span className="h-1 w-1 rounded-full bg-slate-500" />
                            <span>Status {room.status}</span>
                            <span className="h-1 w-1 rounded-full bg-slate-500" />
                            <span>Attempts per player {maxAttempts}</span>
                          </div>

                          <div className="flex flex-wrap gap-3">
                            <button
                              type="button"
                              onClick={copyRoomCode}
                              className="rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-white transition hover:border-cyan-300/60 hover:bg-cyan-300/10"
                            >
                              {copied ? "Copied" : "Copy code"}
                            </button>
                            <button
                              type="button"
                              onClick={leaveRoom}
                              disabled={busyAction === "leave"}
                              className="rounded-full border border-white/15 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-white/35 hover:bg-white/6 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {busyAction === "leave" ? "Leaving..." : "Leave room"}
                            </button>
                          </div>
                        </div>
                      </motion.div>

                      {room.status === "waiting" ? (
                        <>
                          <section className="grid gap-6 lg:grid-cols-[1fr_0.9fr]">
                            <div className="rounded-[1.75rem] border border-white/12 bg-black/20 p-6 backdrop-blur-xl sm:p-7">
                              <SectionEyebrow label="Waiting room" />
                              <h3 className="mt-3 text-2xl font-semibold text-white">Assemble your guess crew</h3>
                              <p className="mt-3 max-w-xl text-slate-300">
                                Share the room code, let everyone join anonymously, then have the host launch the round.
                              </p>

                              <div className="mt-8 grid gap-4 text-sm text-slate-300 sm:grid-cols-3">
                                <StatItem label="Host" value={room.players[room.hostId]?.name ?? "Unknown"} />
                                <StatItem label="Room code" value={room.code} />
                                <StatItem label="Ready to start" value={players.length >= 2 ? "Yes" : "Need 2+"} />
                              </div>

                              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                                <div className="rounded-[1.2rem] border border-cyan-300/25 bg-gradient-to-br from-cyan-400/10 via-white/6 to-blue-500/10 p-4 shadow-lg shadow-cyan-500/10">
                                  <div className="flex items-center justify-between gap-3">
                                    <div>
                                      <p className="text-xs uppercase tracking-[0.28em] text-slate-400">Secret range</p>
                                      <p className="text-sm text-white">1 — {maxSecretValueDraft}</p>
                                    </div>
                                    <input
                                      type="number"
                                      min={MIN_SECRET_VALUE}
                                      max={MAX_SECRET_VALUE}
                                      value={maxSecretValueDraft}
                                      onChange={(event) => setMaxSecretValueDraft(clampNumber(event.target.valueAsNumber, MIN_SECRET_VALUE, MAX_SECRET_VALUE))}
                                      onBlur={() => commitSecretRange()}
                                      onKeyDown={(event) => {
                                        if (event.key === "Enter") {
                                          event.preventDefault();
                                          commitSecretRange();
                                        }
                                      }}
                                      disabled={!isHost || room.status !== "waiting" || busyAction === "settings"}
                                      className="h-11 w-24 rounded-lg border border-white/15 bg-black/30 px-3 text-right text-white outline-none transition focus:border-cyan-300/60 disabled:cursor-not-allowed disabled:opacity-60"
                                    />
                                  </div>
                                  <p className="mt-2 text-xs text-slate-400">
                                    {isHost ? "Host can widen the secret range before launching the round." : `Host set the upper bound to ${secretRangeUpper}.`}
                                  </p>
                                </div>

                                <div className="rounded-[1.2rem] border border-white/10 bg-gradient-to-br from-fuchsia-400/10 via-white/6 to-amber-400/10 p-4 shadow-lg shadow-fuchsia-500/10">
                                  <div className="flex items-center justify-between gap-3">
                                    <div>
                                      <p className="text-xs uppercase tracking-[0.28em] text-slate-400">Attempts each</p>
                                      <p className="text-sm text-white">{maxAttemptsDraft} tries</p>
                                    </div>
                                    <input
                                      type="number"
                                      min={MIN_ATTEMPTS}
                                      max={MAX_ATTEMPTS}
                                      value={maxAttemptsDraft}
                                      onChange={(event) => setMaxAttemptsDraft(clampNumber(event.target.valueAsNumber, MIN_ATTEMPTS, MAX_ATTEMPTS))}
                                      onBlur={() => commitMaxAttempts()}
                                      onKeyDown={(event) => {
                                        if (event.key === "Enter") {
                                          event.preventDefault();
                                          commitMaxAttempts();
                                        }
                                      }}
                                      disabled={!isHost || room.status !== "waiting" || busyAction === "settings"}
                                      className="h-11 w-24 rounded-lg border border-white/15 bg-black/30 px-3 text-right text-white outline-none transition focus:border-cyan-300/60 disabled:cursor-not-allowed disabled:opacity-60"
                                    />
                                  </div>
                                  <p className="mt-2 text-xs text-slate-400">
                                    {isHost ? "Increase attempts for a longer round before starting." : `${maxAttemptsDraft} attempts available this round.`}
                                  </p>
                                </div>
                              </div>

                              <div className="mt-8 flex flex-wrap gap-3">
                                <button
                                  type="button"
                                  onClick={startGame}
                                  disabled={!canStartGame || busyAction === "start"}
                                  className="rounded-full bg-cyan-300 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                                >
                                  {busyAction === "start" ? "Starting..." : isHost ? "Start game" : "Waiting for host"}
                                </button>
                                {!canStartGame && isHost ? (
                                  <p className="self-center text-sm text-slate-400">At least two players must join before the game starts.</p>
                                ) : null}
                              </div>
                            </div>

                            <div className="rounded-[1.75rem] border border-white/12 bg-white/5 p-6 backdrop-blur-xl sm:p-7">
                              <SectionEyebrow label="Lobby rules" />
                              <div className="mt-4 space-y-4 text-sm leading-7 text-slate-300">
                                <p>1. Firebase generates a number from 1 to {secretRangeUpper} once the host starts.</p>
                                <p>2. Turn order follows the lobby list and loops until everyone is out of attempts ({maxAttempts} each).</p>
                                <p>3. Guess feedback appears in real time for every player in the room.</p>
                              </div>
                            </div>
                          </section>

                          {winnerPopup ? (
                            <motion.div
                              initial={{ opacity: 0, y: 12, scale: 0.98 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: -10 }}
                              className="fixed inset-x-0 bottom-8 z-20 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-emerald-300/40 bg-emerald-500/15 px-5 py-4 shadow-2xl backdrop-blur"
                            >
                              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400/30 text-2xl">🎉</div>
                              <div>
                                <p className="text-sm uppercase tracking-[0.3em] text-emerald-200/90">Winner</p>
                                <p className="text-base font-semibold text-white">{winnerPopup} cracked the code!</p>
                              </div>
                            </motion.div>
                          ) : null}
                        </>
                      ) : null}

                      {room.status === "playing" ? (
                        <section className="rounded-[1.75rem] border border-white/12 bg-black/20 p-6 backdrop-blur-xl sm:p-7">
                          <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-end">
                            <div>
                              <SectionEyebrow label="Your station" />
                              <h3 className="mt-3 text-2xl font-semibold text-white">Guess when the turn tracker points at you</h3>
                              <p className="mt-3 max-w-xl text-slate-300">
                                Every guess is synchronized instantly, so everyone sees the same hint history and turn order.
                              </p>
                              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                                <StatItem label="Remaining attempts" value={`${currentPlayer ? maxAttempts - currentPlayer.attemptsUsed : 0}`} />
                                <StatItem label="Latest hint" value={myLatestGuess?.result ?? "No guesses yet"} />
                              </div>
                            </div>

                            <form
                              onSubmit={(event) => {
                                event.preventDefault();
                                void submitGuess();
                              }}
                              className="space-y-4"
                            >
                              <label className="block text-sm font-medium text-slate-300" htmlFor="guess-input">
                                Enter a number between 1 and {secretRangeUpper}
                              </label>
                              <div className="flex flex-col gap-3 sm:flex-row">
                                <input
                                  id="guess-input"
                                  inputMode="numeric"
                                  value={guessInput}
                                  onChange={(event) => setGuessInput(event.target.value.replace(/[^0-9]/g, ""))}
                                  placeholder="42"
                                  disabled={!isMyTurn || busyAction === "guess"}
                                  className="h-14 flex-1 rounded-2xl border border-white/12 bg-white/7 px-5 text-lg text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/60 disabled:cursor-not-allowed disabled:opacity-60"
                                />
                                <button
                                  type="submit"
                                  disabled={!isMyTurn || busyAction === "guess" || !currentPlayer || currentPlayer.attemptsUsed >= maxAttempts}
                                  className="h-14 rounded-2xl bg-cyan-300 px-6 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                                >
                                  {busyAction === "guess" ? "Sending..." : isMyTurn ? "Lock guess" : "Waiting turn"}
                                </button>
                              </div>
                              <p className="text-sm text-slate-400">
                                {isMyTurn
                                  ? "Your guess will be saved to Firebase and broadcast to the whole room."
                                  : `Current turn: ${room.players[room.currentTurnPlayerId ?? ""]?.name ?? "Another player"}`}
                              </p>
                            </form>
                          </div>
                        </section>
                      ) : null}

                      {room.status === "finished" ? (
                        <section className="rounded-[1.75rem] border border-white/12 bg-black/20 p-6 backdrop-blur-xl sm:p-7">
                          <SectionEyebrow label="Results" />
                          <div className="mt-4 grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
                            <div>
                              <h3 className="text-3xl font-semibold text-white sm:text-4xl">
                                {room.winnerName ? `${room.winnerName} wins the round` : "Game over"}
                              </h3>
                              <p className="mt-3 max-w-xl text-slate-300">
                                {room.winnerName
                                  ? `${room.winnerName} found the secret number before the lobby ran out of turns.`
                                  : "Every player spent all seven attempts before the number was found."}
                              </p>
                            </div>

                            <div className="rounded-[1.5rem] border border-cyan-300/20 bg-cyan-300/8 p-6 text-center">
                              <div className="text-xs uppercase tracking-[0.35em] text-cyan-300/80">Secret number</div>
                              <div className="mt-3 text-6xl font-semibold text-white">{room.secretNumber ?? "?"}</div>
                            </div>
                          </div>

                          <div className="mt-8 flex flex-wrap gap-3">
                            <button
                              type="button"
                              onClick={leaveRoom}
                              disabled={busyAction === "leave"}
                              className="rounded-full bg-cyan-300 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                            >
                              {busyAction === "leave" ? "Leaving..." : "Back to home"}
                            </button>
                            <button
                              type="button"
                              onClick={copyRoomCode}
                              className="rounded-full border border-white/15 px-5 py-3 text-sm font-medium text-white transition hover:border-cyan-300/60 hover:bg-cyan-300/10"
                            >
                              {copied ? "Copied" : "Copy room code"}
                            </button>
                          </div>
                        </section>
                      ) : null}

                      {errorMessage ? <ErrorBanner message={errorMessage} /> : null}
                    </section>

                    <aside className="space-y-6">
                      <div className="rounded-[1.75rem] border border-white/12 bg-white/6 p-6 backdrop-blur-xl sm:p-7">
                        <SectionEyebrow label="Players" />
                        <PlayerRoster
                          players={players}
                          hostId={room.hostId}
                          currentTurnPlayerId={room.currentTurnPlayerId}
                          currentUserId={userId}
                          maxAttempts={maxAttempts}
                        />
                      </div>

                      <div className="rounded-[1.75rem] border border-white/12 bg-black/20 p-6 backdrop-blur-xl sm:p-7">
                        <SectionEyebrow label="Guess history" />
                        <GuessTimeline guesses={guesses} currentUserId={userId} />
                      </div>
                    </aside>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>
    </div>
  );
}

function HomeScreen({
  displayName,
  roomCodeInput,
  errorMessage,
  busyAction,
  onDisplayNameChange,
  onRoomCodeInputChange,
  onCreateRoom,
  onJoinRoom,
}: {
  displayName: string;
  roomCodeInput: string;
  errorMessage: string;
  busyAction: "create" | "join" | "start" | "guess" | "leave" | "settings" | null;
  onDisplayNameChange: (value: string) => void;
  onRoomCodeInputChange: (value: string) => void;
  onCreateRoom: () => void;
  onJoinRoom: () => void;
}) {
  return (
    <div className="grid items-center gap-12 lg:grid-cols-[1.2fr_0.8fr] lg:gap-16">
      <section className="space-y-8">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="space-y-6"
        >
          <p className="text-xs uppercase tracking-[0.42em] text-cyan-300/80">Modern realtime number duel</p>
          <div className="space-y-4">
            <h2 className="max-w-4xl text-5xl font-semibold tracking-tight text-white sm:text-6xl lg:text-7xl">
              GUESS//GRID turns the classic number hunt into a live party lobby.
            </h2>
            <p className="max-w-2xl text-lg leading-8 text-slate-300 sm:text-xl">
              Create a room, invite friends with a code, and let Firebase keep every guess, hint, and turn perfectly in sync.
            </p>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.08 }}
          className="grid gap-4 border-t border-white/10 pt-6 text-sm text-slate-300 sm:grid-cols-3"
        >
          <p>Anonymous sign-in keeps the room setup instant.</p>
          <p>Realtime Database broadcasts guesses, hints, and winners live.</p>
          <p>Mobile-friendly layout works like a simple online party game lobby.</p>
        </motion.div>
      </section>

      <section className="relative overflow-hidden rounded-[2rem] border border-white/12 bg-white/6 p-6 backdrop-blur-xl sm:p-8">
        <motion.div
          aria-hidden="true"
          animate={{ rotate: 360 }}
          transition={{ duration: 18, repeat: Number.POSITIVE_INFINITY, ease: "linear" }}
          className="pointer-events-none absolute right-[-4.5rem] top-[-4.5rem] flex h-44 w-44 items-center justify-center rounded-full border border-cyan-300/20 text-7xl font-semibold text-white/10"
        >
          37
        </motion.div>

        <SectionEyebrow label="Jump in" />
        <h3 className="mt-3 text-2xl font-semibold text-white">Create a lobby or join one with a room code</h3>
        <p className="mt-3 text-slate-300">Pick a display name first. Firebase Authentication will sign you in anonymously behind the scenes.</p>

        <div className="mt-8 space-y-4">
          <label className="block text-sm font-medium text-slate-300" htmlFor="player-name">
            Player name
          </label>
          <input
            id="player-name"
            value={displayName}
            onChange={(event) => onDisplayNameChange(event.target.value)}
            placeholder="Skyler"
            maxLength={20}
            className="h-14 w-full rounded-2xl border border-white/12 bg-black/25 px-5 text-lg text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/60"
          />
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={onCreateRoom}
            disabled={busyAction === "create"}
            className="h-14 rounded-2xl bg-cyan-300 px-5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
          >
            {busyAction === "create" ? "Creating room..." : "Create room"}
          </button>

          <div className="flex gap-3">
            <input
              value={roomCodeInput}
              onChange={(event) => onRoomCodeInputChange(event.target.value.replace(/[^A-Z0-9]/gi, "").slice(0, 6).toUpperCase())}
              placeholder="ROOM42"
              maxLength={6}
              className="h-14 min-w-0 flex-1 rounded-2xl border border-white/12 bg-black/25 px-5 text-lg uppercase text-white outline-none transition placeholder:text-slate-500 focus:border-cyan-300/60"
            />
            <button
              type="button"
              onClick={onJoinRoom}
              disabled={busyAction === "join"}
              className="h-14 rounded-2xl border border-white/15 px-5 text-sm font-medium text-white transition hover:border-cyan-300/60 hover:bg-cyan-300/10 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busyAction === "join" ? "Joining..." : "Join"}
            </button>
          </div>
        </div>

        {errorMessage ? <ErrorBanner className="mt-6" message={errorMessage} /> : null}
      </section>
    </div>
  );
}

function SetupScreen() {
  return (
    <div className="mx-auto w-full max-w-4xl rounded-[2rem] border border-amber-300/20 bg-amber-300/8 p-6 backdrop-blur-xl sm:p-8">
      <SectionEyebrow label="Firebase setup needed" />
      <h2 className="mt-3 text-3xl font-semibold text-white sm:text-4xl">Add your Firebase web app keys to start the multiplayer lobby</h2>
      <p className="mt-4 max-w-2xl text-slate-200">
        This project expects a Firebase Free Tier project with Anonymous Authentication and Realtime Database enabled.
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-[1.5rem] border border-white/10 bg-black/20 p-5 text-sm leading-7 text-slate-200">
          <p>1. Create a Firebase project and add a Web App.</p>
          <p>2. Enable Authentication and turn on Anonymous sign-in.</p>
          <p>3. Enable Realtime Database in your preferred region.</p>
          <p>4. Copy the credentials into a local .env file using .env.example.</p>
          <p>5. Run the app again and the lobby will connect.</p>
        </div>

        <div className="rounded-[1.5rem] border border-white/10 bg-black/20 p-5 font-mono text-sm leading-7 text-cyan-100">
          <p>VITE_FIREBASE_API_KEY=...</p>
          <p>VITE_FIREBASE_AUTH_DOMAIN=...</p>
          <p>VITE_FIREBASE_DATABASE_URL=...</p>
          <p>VITE_FIREBASE_PROJECT_ID=...</p>
          <p>VITE_FIREBASE_STORAGE_BUCKET=...</p>
          <p>VITE_FIREBASE_MESSAGING_SENDER_ID=...</p>
          <p>VITE_FIREBASE_APP_ID=...</p>
        </div>
      </div>
    </div>
  );
}

function CenteredStatus({ title, description }: { title: string; description: string }) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-center rounded-[2rem] border border-white/10 bg-white/6 px-8 py-16 text-center backdrop-blur-xl">
      <motion.div
        animate={{ scale: [1, 1.08, 1] }}
        transition={{ duration: 1.6, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
        className="h-4 w-4 rounded-full bg-cyan-300"
      />
      <h2 className="mt-6 text-3xl font-semibold text-white">{title}</h2>
      <p className="mt-3 max-w-xl text-slate-300">{description}</p>
    </div>
  );
}

function BackgroundScene() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="arena-grid absolute inset-0 opacity-60" />
      <motion.div
        animate={{ x: [0, 40, -20, 0], y: [0, -30, 20, 0] }}
        transition={{ duration: 14, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
        className="absolute left-[-10rem] top-[-8rem] h-80 w-80 rounded-full bg-cyan-400/18 blur-3xl"
      />
      <motion.div
        animate={{ x: [0, -40, 15, 0], y: [0, 30, -15, 0] }}
        transition={{ duration: 18, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
        className="absolute bottom-[-10rem] right-[-8rem] h-96 w-96 rounded-full bg-fuchsia-500/16 blur-3xl"
      />
      <motion.div
        animate={{ opacity: [0.2, 0.5, 0.2] }}
        transition={{ duration: 4.5, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/80 to-transparent"
      />
    </div>
  );
}

function PlayerRoster({
  players,
  hostId,
  currentTurnPlayerId,
  currentUserId,
  maxAttempts,
}: {
  players: PlayerView[];
  hostId: string;
  currentTurnPlayerId: string | null;
  currentUserId: string | null;
  maxAttempts: number;
}) {
  if (players.length === 0) {
    return <p className="mt-4 text-sm text-slate-400">Players will appear here once the room syncs.</p>;
  }

  return (
    <div className="mt-4 space-y-4">
      {players.map((player, index) => {
        const isCurrentTurn = player.id === currentTurnPlayerId;

        return (
          <motion.div
            key={player.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: index * 0.04 }}
            className={cn(
              "rounded-[1.4rem] border p-4 transition",
              isCurrentTurn ? "border-cyan-300/50 bg-cyan-300/10" : "border-white/10 bg-white/4",
            )}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-base font-medium text-white">{player.name}</p>
                  {player.id === currentUserId ? <span className="text-xs uppercase tracking-[0.25em] text-cyan-300/80">You</span> : null}
                </div>
                <p className="mt-1 text-sm text-slate-400">
                  {player.id === hostId ? "Host" : "Player"}
                  {isCurrentTurn ? " / Current turn" : ""}
                </p>
              </div>

              <div className="text-right">
                <p className="text-sm font-medium text-white">{player.remainingAttempts} left</p>
                <p className="text-xs text-slate-500">Attempt {player.attemptsUsed}/{maxAttempts}</p>
              </div>
            </div>

            <div className="mt-4 h-2 rounded-full bg-white/8">
              <div
                className={cn("h-2 rounded-full transition-all", isCurrentTurn ? "bg-cyan-300" : "bg-white/50")}
                style={{ width: `${((maxAttempts - player.remainingAttempts) / maxAttempts) * 100}%` }}
              />
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}

function GuessTimeline({
  guesses,
  currentUserId,
}: {
  guesses: Array<GuessEntry & { id: string }>;
  currentUserId: string | null;
}) {
  if (guesses.length === 0) {
    return <p className="mt-4 text-sm text-slate-400">No guesses yet. The realtime feed will appear here.</p>;
  }

  return (
    <div className="mt-4 max-h-[28rem] space-y-3 overflow-y-auto pr-1">
      {guesses.map((guess) => (
        <div key={guess.id} className="rounded-[1.35rem] border border-white/10 bg-white/4 p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-white">
                {guess.playerName}
                {guess.playerId === currentUserId ? <span className="ml-2 text-cyan-300/80">(You)</span> : null}
              </p>
              <p className="mt-1 text-xs uppercase tracking-[0.25em] text-slate-500">Attempt {guess.attemptNumber}</p>
            </div>
            <div className="text-right">
              <p className="text-2xl font-semibold text-white">{guess.value}</p>
              <p className={cn("text-sm", resultClassName(guess.result))}>{guess.result}</p>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[1.3rem] border border-white/10 bg-white/4 p-4">
      <div className="text-xs uppercase tracking-[0.28em] text-slate-500">{label}</div>
      <div className="mt-2 text-lg font-medium text-white">{value}</div>
    </div>
  );
}

function SectionEyebrow({ label }: { label: string }) {
  return <p className="text-xs uppercase tracking-[0.34em] text-cyan-300/80">{label}</p>;
}

function ErrorBanner({ message, className }: { message: string; className?: string }) {
  return (
    <div className={cn("rounded-[1.3rem] border border-rose-400/20 bg-rose-400/8 px-4 py-3 text-sm text-rose-100", className)}>
      {message}
    </div>
  );
}

function normalizePlayerOrder(value: RoomRecord["playerOrder"] | undefined) {
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string");
  }

  if (!value || typeof value !== "object") {
    return [] as string[];
  }

  return Object.values(value).filter((entry): entry is string => typeof entry === "string");
}

function getNextEligiblePlayer(
  order: string[],
  players: Record<string, RoomPlayer>,
  currentId?: string | null,
  attemptsLimit = DEFAULT_MAX_ATTEMPTS,
) {
  if (order.length === 0) {
    return null;
  }

  const startIndex = currentId ? order.indexOf(currentId) : -1;

  for (let offset = 1; offset <= order.length; offset += 1) {
    const candidateId = order[(startIndex + offset + order.length) % order.length];
    const candidate = players[candidateId];

    if (candidate && candidate.attemptsUsed < attemptsLimit) {
      return candidateId;
    }
  }

  return null;
}

function generateRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  return Array.from({ length: 6 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
}

function randomSecretNumber(max = DEFAULT_MAX_SECRET_VALUE) {
  const safeMax = clampNumber(max, 1, MAX_SECRET_VALUE);
  return Math.floor(Math.random() * safeMax) + 1;
}

function sanitizeName(value: string) {
  return value.trim().replace(/\s+/g, " ").slice(0, 20);
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

function resultClassName(result: GuessResult) {
  if (result === "Correct") {
    return "text-emerald-300";
  }

  return result === "Too low" ? "text-sky-300" : "text-rose-300";
}

function clampNumber(value: number, min: number, max: number) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}
