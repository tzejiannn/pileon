# Pile On

A word game for 2 to 6 people on their own phones. Everyone builds on one shared pile.

## Put it online (free, about 10 minutes)

You need [Node.js](https://nodejs.org) 22 or newer and a free [Cloudflare](https://dash.cloudflare.com/sign-up) account.

    npm install
    npx wrangler login
    npm run deploy

The first deploy asks you to pick a workers.dev name, then prints your address, such as
`https://pile-on.yourname.workers.dev`. Open it, start a table and send friends the invite link.

To update the site later, change the code and run `npm run deploy` again.

## Run it on your computer

    npm run dev      # then open http://localhost:8787
    npm test         # checks the rules

To play against yourself, open a second window in private mode. Two normal windows count as the same player.

## Where things are

- `src/logic.js`: the rules. Hand limits, draws, tokens and letter counts are at the top.
- `src/worker.js`: the server. One Durable Object per table keeps hands secret and runs the clock.
- `src/words.txt`: the dictionary, one lowercase word per line, 2 to 12 letters. Add or remove words freely.
- `public/`: the website itself. Plain HTML, CSS and JavaScript, with no build step.

Word list: `an-array-of-english-words` (MIT), from the Letterpress word list, plus a few modern words.
