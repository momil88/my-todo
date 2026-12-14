# My To-Do List

A to-do app you install on your phone and computer. Urgent / General / Long-term priorities, paste-a-list bulk add, tick off, works offline,
syncs between devices, and sends 2 to 3 reminder notifications a day.

- **App + database + notifications:** Firebase (free Spark plan): Hosting, Firestore, Google sign-in, Cloud Messaging.
- **Daily reminder timer:** GitHub Actions (`.github/workflows/reminders.yml`), every 30 minutes; it sends a reminder
  when one of your times (default 9:00, 13:00, 18:00 in your time zone), listing what is in Urgent has passed and hasn't been sent today.
- **Publishing:** every push to `main` builds the app and deploys it (`.github/workflows/deploy.yml`).

## One-time setup

### Firebase (console.firebase.google.com)
1. **Create a project** (Google Analytics can be off). It stays on the free plan.
2. **Build → Authentication → Get started → Google → Enable → Save.**
3. **Build → Firestore Database → Create database →** pick a location near you → **production mode**.
4. **Project settings (gear) → General → Your apps → Web (`</>`)**, register an app, and copy the `firebaseConfig`
   values into `src/config.js`. Keep `authDomain` as `<project-id>.firebaseapp.com` (Google sign-in only allows that address by default).
5. **Project settings → Cloud Messaging → Web Push certificates → Generate key pair**, and put the key in `vapidKey`
   in `src/config.js`.
6. **Project settings → Service accounts → Generate new private key.** This downloads a JSON file. Keep it private.

### Let GitHub publish the app (once)
7. Open console.cloud.google.com → **IAM & Admin → IAM**, pick your project, click the pencil next to the account
   named `firebase-adminsdk-…`, **Add another role → Firebase Admin → Save.**

### GitHub
8. In this repository: **Settings → Secrets and variables → Actions → New repository secret.**
   Name: `FIREBASE_SERVICE_ACCOUNT`. Value: paste the whole contents of the JSON file from step 6.
9. **Actions → Deploy app → Run workflow.** When it's green, the app is live at `https://<project-id>.web.app`.

## Using it
- **iPhone:** open the link in Safari → Share → Add to Home Screen. Open it from the Home Screen, sign in,
  then Reminders → Turn on reminders.
- **Android:** open it in Chrome → ⋮ → Install app. Sign in, then Reminders → Turn on reminders.
- **Computer:** open it in Chrome → install icon in the address bar. Sign in.
- **Test a real reminder:** GitHub → Actions → Send reminders → Run workflow.

## Development
`npm install`, `npm run build`, `npm test` (reminder timing tests).
