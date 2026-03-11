# GUESS//GRID

Modern multiplayer "Guess the Number" built with React, Vite, Tailwind CSS, Firebase Authentication, and Firebase Realtime Database.

## Features

- Create a room and share a short room code
- Join a waiting room with anonymous Firebase Authentication
- Host-controlled game start with a Firebase-generated secret number from 1 to 100
- Turn-based guessing with 7 attempts per player
- Realtime guess history, hints, player roster, and room state updates
- Result screen with winner name or game over reveal
- Responsive UI designed like a lightweight online party game lobby

## Firebase Setup Instructions

1. Create a Firebase project on the Firebase Free Tier.
2. In Firebase Console, add a Web App to your project.
3. Enable Authentication.
4. Turn on the Anonymous provider in Authentication > Sign-in method.
5. Create a Realtime Database and choose a region.
6. Copy `.env.example` to `.env` and paste in your Firebase web app values.
7. Start the app with `npm run dev`.

## Suggested Realtime Database Rules

Use authenticated access for the room tree while you are developing:

```json
{
  "rules": {
    ".read": "auth != null",
    ".write": "auth != null"
  }
}
```

For production, tighten rules around room membership and room ownership.

## Local Development

1. Install dependencies with `npm install`.
2. Add your Firebase keys to `.env`.
3. Run `npm run dev`.
4. Open the local Vite URL in two browser windows or devices to test multiplayer turns.

## Project Structure

```text
.
|- .env.example
|- README.md
|- src/
|  |- App.tsx              # Home, waiting room, game, and results screens
|  |- index.css            # Tailwind import and global visual styles
|  |- lib/
|  |  |- firebase.ts       # Firebase initialization and anonymous auth helper
|  |- utils/
|  |  |- cn.ts             # Tailwind class merge helper
|  |- vite-env.d.ts        # Vite env variable typing
|- index.html
```

## Realtime Database Shape

```text
rooms/
  ROOM42/
    hostId
    status
    secretNumber
    currentTurnPlayerId
    winnerId
    winnerName
    playerOrder/
    players/
      playerId/
        name
        attemptsUsed
        joinedAt
    guesses/
      guessId/
        playerId
        playerName
        value
        result
        attemptNumber
        createdAt
```

## Deployment Steps For Firebase Hosting

1. Build the app with `npm run build`.
2. Install Firebase CLI if needed with `npm install -g firebase-tools`.
3. Run `firebase login`.
4. Run `firebase init hosting`.
5. Select your Firebase project.
6. Set `dist` as the public directory.
7. Choose `Yes` when asked to configure as a single-page app.
8. Choose `No` when asked to overwrite `index.html`.
9. Run `firebase deploy`.

## Gameplay Notes

- The host creates the room and shares the room code.
- Players join before the game starts.
- When the host starts, the app writes a secret number from 1 to 100 into the room state.
- Turns rotate through the player order.
- Each player gets 7 attempts.
- A correct guess ends the match immediately.
- If every player uses all 7 attempts, the result screen reveals the secret number and shows game over.
