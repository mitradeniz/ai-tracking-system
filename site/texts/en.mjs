export default {
  /** As in lang="", the direction of writing, its own name in the menu, and as og:locale. */
  lang: "en",
  dir: "ltr",
  name: "English",
  locale: "en_US",
  languages: "Languages",
  lost: ["This page is not here.", "Go to the start page"],

  title: "AI Tracking System: your AI coding chats, on your phone",
  description: "Run many AI coding chats side by side on your own computer. The cloud version shows what waits for you on your phone and takes your answer, over a hub that cannot read it.",
  skip: "Skip to the content",
  nav: { what: "What it is for", play: "Try it", phone: "On your phone", needs: "Requirements", questions: "Questions", setup: "Setup" },
  stop: ["Stop everything", "Go on"],

  shareAlt: "The logo, the words Leave the desk. Keep the swarm., and the phone app with a question and its answers as buttons",

  hero: {
    head: ["Leave the desk.", "Keep the swarm."],
    text: "AI Tracking System runs many jobs at once with the AI coding tools of different providers, on one computer or several, under one manager. An Android app shows what waits for you and takes your answer.",
    setup: "How to set it up",
    source: "See it on GitHub",
    logoAlt: "The logo: the Eye of Ra and .ai, sprayed in white; the a is a circled A",
  },

  many: {
    head: ["Many computers.", "Many AI tools.", "Many jobs.", "One manager."],
    text: "Claude Code on one computer, Codex beside it, Copilot on the next: each takes its own task of the same plan, all at once. Ra keeps watch over them, and brings you only what is yours to decide.",
    label: "An example",
    machines: [
      ["MacBook Air", [["Claude Code", "Write the signup backend", "at work"], ["Codex", "Build the landing page", "at work"]]],
      ["Mac mini", [["Copilot", "Write the page's words", "done"], ["Antigravity", "Check it before launch", "asks"]]],
    ],
    ra: ["Ra, the manager", "answers, reviews, sends the next task"],
    you: ["You", "decide what only you can"],
    items: [
      ["Mix the providers", "Codex, Claude Code, Copilot, Antigravity, Cursor and DeepSeek in one plan, each with your own sign-in. When one reaches its usage limit, the others go on."],
      ["Many jobs at once", "As many as you set, in one project or in several. What must wait for something waits; the rest runs."],
      ["One plan on every computer", "The same tasks and the same board on each. A ready task goes to the computer that has room for it."],
      ["One manager for each project", "You choose which AI it is. It works on one of your computers and answers the plain questions of the chats on the others too."],
    ],
    note: "Several computers on one project come with the next version. What gives a chat on another computer a right always waits for you.",
  },

  manifesto: {
    head: "Manifesto",
    lines: [
      ["No masters. Just agents.", "Every chat runs in its own session. You write the plan, not the orders."],
      ["Follow the green task.", "Green: everything it waits for is done and its chat is free. Send it."],
      ["The board knows.", "Every task says why it waits. Every problem comes with its fix."],
      ["Sleep. Ra keeps watch.", "An AI of your choice answers, approves and re-plans while you are away."],
      ["You speak, Ra goes quiet.", "Write to a chat yourself, and its task is yours until you hand it back."],
      ["127.0.0.1 by default.", "No account. No telemetry. The plan is a file you commit."],
    ],
  },

  what: {
    head: "What it is for",
    text: "One AI chat is a conversation. Six of them are a mess of windows: who waits for whom, who asked something an hour ago, what is done? This app keeps them on one plan and one board, and tells you the one thing that needs you.",
    steps: [
      ["Write the plan", "The tasks, which chat takes each, and what waits for what. An AI can write it with you, and you see all of it before anything is saved."],
      ["Let the chats work", "With automatic dispatch, free chats start what is ready, several at once. Each works in your repository, in a session of its own, and reports back."],
      ["Answer from your phone", "A chat that needs a decision asks. Its question is on your phone with the options as buttons: tap one, and the chat goes on."],
    ],
  },

  play: {
    head: "Run a swarm",
    text: "Six tasks, three chats. The lit tasks are ready: send them. One chat will ask you something. Or hand it all to Ra and see what is still left to you.",
    note: "A replay on this page: no AI runs here, and nothing is sent.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Agree on the signup API", waits: [], steps: ["reads the plan", "writes the contract", "checks the contract"] },
      { id: "T-02", lane: 1, title: "Build the landing page", waits: ["T-01"], steps: ["reads the contract", "builds the form", "runs the tests"] },
      { id: "T-03", lane: 0, title: "Write the signup backend", waits: ["T-01"], steps: ["writes the endpoint", "sets the limit", "runs the tests"], ask: ["What should the signup limit count?", "Address and e-mail", "Address only"] },
      { id: "T-04", lane: 2, title: "Write the page's words", waits: [], steps: ["reads the plan", "writes both languages", "checks the length"] },
      { id: "T-05", lane: 1, title: "Connect the form", waits: ["T-02", "T-03"], steps: ["takes out the mock", "calls the real API", "runs the tests"] },
      { id: "T-06", lane: 2, title: "Publish the page", waits: ["T-04", "T-05"], steps: ["builds the page", "waits for your word", "publishes it"], ask: ["Everything is green. Publish the page?", "Publish", "Look once more first"], yours: true },
    ],
    states: { wait: "waits for", ready: "ready · send", lane: "ready · its chat is busy", ask: "asks you", done: "done", idle: "free", busy: "at work" },
    hand: "Your phone",
    calm: "Nothing waits for you.",
    raSees: "Ra looks at it…",
    yours: "This one is yours. Ra does not publish.",
    looked: "You looked. Publish now?",
    ra: "Hand over to Ra",
    again: "Again",
    sent: "sent to", answered: "you answered:", raAnswered: "Ra answered:", finished: "done:", end: "The plan is done. You decided:",
  },

  can: {
    head: "What you can do with it",
    imageAlt: "The desktop app: one lane for each chat, with the tasks that run, wait and need you",
    items: [
      ["Run chats side by side", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek or any command, with your own sign-in. Chats you run by hand fit in too."],
      ["Have a plan written", "By an AI on your computer, by any other with copy and paste, or by you. Edit tasks, prompts and what waits for what in the app."],
      ["See what is next", "A task unlocks when everything it depends on is done and its chat is free. Every other task says why it waits."],
      ["Leave it running overnight", "Ra, the manager, is an AI you choose. It answers chats, reviews work and sends failed tasks again."],
      ["Fix what broke", "What failed or was skipped is told in plain words, with a prompt that fixes it and buttons for decisions."],
      ["Outlast usage limits", "A chat that used up its plan waits for the reset, and then goes on by itself."],
      ["Set how far a chat may go", "Only read, edit files, or full access. A refused step comes to you with its risk, to allow or not."],
      ["Keep it above everything", "A small window stays on top of your editor: who does what, and one click to act."],
      ["Know what a run took", "Time, tool calls, tokens and how full the conversation is, while it runs."],
    ],
  },

  phone: {
    head: "On your phone",
    text: "Four screens of the Android app, with an example project.",
    screens: [
      ["What waits for you", "The question, with its options as buttons. The recommended one is filled.", "The phone app: the eye, one task waits, its question with two answers as buttons"],
      ["Every task", "Why it waits and what its chat wrote last. Write to it, look at it later, or stop it.", "A task on the phone: its question, why it waits, what the chat wrote, a field to write to it"],
      ["Every project", "Its board: what waits for you, what runs, what is next.", "A project's board on the phone: what waits for you, what is running, what is next"],
      ["The manager", "The same conversation as at the desk, with images from the camera or your photos.", "The conversation with the manager on the phone"],
    ],
    more: [
      ["Notifications", "While the app is closed, if you want them. The lock screen says only that something waits."],
      ["Stop everything", "One button, on every computer that can be reached."],
      ["Your finger for risky things", "Giving a chat a right from the phone needs a second key that asks for your fingerprint each time. In the next version that key also changes how much a chat may do, once you allow it at the computer."],
    ],
  },

  computers: {
    head: "Several computers, one project",
    text: "Open the project on a second computer too, and both work on it, over the same hub.",
    items: [
      ["One plan.", "A task you add or change on one is changed on the other, also when that one was off. If both changed the same thing, you see both versions and choose."],
      ["One board.", "Each task says on which computer its chat works. What is finished on one is finished on all."],
      ["Work goes where there is room.", "With automatic dispatch, a ready task goes to the other computer when its chat is not set up here, has reached its usage limit, or enough chats run. That computer decides by its own settings."],
      ["Answer from any of them.", "What a chat asks shows on your other computers, and the manager answers the plain questions. A right is given at the computer the chat runs on."],
    ],
    note: "This comes with the next version. It was tried with two copies of the app on one Mac and a real hub, not yet with two Macs.",
    imageAlt: "Two lanes of the board: Claude A works on a MacBook Air and its task needs you, with its question; Codex A works on this computer",
    caption: "Claude A runs on the MacBook Air and asks. Codex A runs on this computer.",
  },

  way: {
    head: "The hub in the middle cannot read it",
    text: "Between your computers and your phone is the hub, a small server of your own. It passes on what is encrypted for the devices you approved. The chats never run there.",
    message: "What should the signup limit count?",
    computer: ["Your computer", "The chats and the manager work here."],
    hub: ["The hub", "It passes this on."],
    phone: ["Your phone", "You read it and answer."],
    type: "Write something here",
    live: "Encrypted in your browser as you type, with AES-256-GCM, and sent nowhere. The app uses the same cipher, with keys that only your devices have.",
    noiseLabel: "Unreadable characters",
  },

  security: {
    head: "Security in short",
    items: [
      ["The hub cannot read", "your tasks, conversations, images or commands. They are encrypted for the devices you approved."],
      ["The hub cannot give orders.", "Your computer does only what a device it trusts has signed. Trust comes from a code that you type."],
      ["A lost phone", "is taken out on the computer. What is written afterwards is closed to it."],
      ["What the hub does see:", "device names, project ids, when and how much is sent, and from which address."],
      ["What this does not stop:", "a chat with full access runs as you, and could take your computer's keys."],
      ["How far to trust it:", "no security expert has reviewed it. A separate AI chat did, in four rounds in December 2026. What it rated critical, high or medium is closed; some small points are still open. It has not seen what is newer, such as several computers on one project."],
    ],
    link: "Read all of it on GitHub",
    imageAlt: "The desktop app's Cloud settings: this computer's code, the field to approve a device, and an approved computer and phone",
    caption: "You decide which device is in: Settings → Cloud in the desktop app.",
  },

  needs: {
    head: "Where it runs",
    text: "One computer is enough. The phone and further computers are optional, and only they need a server.",
    columns: ["System", "What it does there", "What it needs"],
    rows: [
      ["macOS", "The desktop app, with everything: installs with a double-click, updates itself, opens chats in Terminal windows.", "macOS 13 or newer"],
      ["Windows", "The desktop app. You build the installer (.exe) from the source; it is not code-signed. No one-click update and no Terminal windows for chats yet.", "Windows 10 or newer"],
      ["Linux", "The desktop app, as an .AppImage that you build from the source. No one-click update and no Terminal windows for chats yet.", "A 64-bit desktop"],
      ["Android", "The phone app: questions, tasks, the manager, notifications. You build it and put it on the phone by cable.", "Android 12 or newer"],
      ["Your server", "The hub, for the phone and further computers. It passes on what it cannot read.", "Ubuntu 24.04, 1 GB of memory, a domain name"],
      ["iPhone", "There is no app for it.", "Not yet"],
    ],
    alsoHead: "Also on your computer",
    also: [
      ["To build the app", "Node.js 22.12 or newer, and git. The installed app does not need Node.js."],
      ["For chats that run by themselves", "At least one AI tool of the list above, signed in with your own account. Without one, chats work by copy and paste."],
      ["To build the phone app", "A Mac or Linux terminal, JDK 17 or newer and the Android SDK with platform 37.1."],
    ],
    link: "Install the desktop app",
  },

  state: {
    head: "Where it stands",
    tried: ["Tried", "On a phone with Android 12 and a real server: pairing, answering, writing to the manager with an image, stopping, changing networks, notifications with the phone locked, giving a permission with the fingerprint."],
    untried: ["Not tried yet", "Two real Macs on one project. A Windows or Linux computer on the hub, beyond the automatic tests. The phone app with a screen reader. The signed release of the phone app with a real hub and on a real phone."],
    next: ["In the next version", "Several computers on one project, and changing how much a chat may do from the phone. Both are written and not in version 0.3.0."],
    missing: ["Not there yet", "An iPhone app. A desktop app to download ready-made: you build it from the source, on a Mac with a double-click."],
  },

  faq: {
    head: "Questions",
    items: [
      ["Does it bring its own AI?", "No. It starts the AI tools on your computer, such as Claude Code or Codex, with your own sign-in and plan. A chat that you run by hand works too, with copy and paste."],
      ["Do I need the cloud version?", "Not on one computer. The desktop app works there without a hub, a phone or an account. The hub is for the phone and for further computers."],
      ["Does my code go to the hub?", "Your repository does not. The plan, the board, questions, answers and images do, encrypted for your devices; a chat may quote code in what it writes. The AI tools talk to their own providers, as they do without this app."],
      ["Does my computer have to stay on?", "Yes, the chats and the manager work there. While it is off, the phone shows when it was last seen and the last board, and sends nothing."],
      ["What if the hub is down?", "The chats on your computers go on. The phone and the other computers get what they missed when the hub is back."],
      ["What does the manager leave to me?", "Spending money, accounts, legal terms, publishing and deleting."],
      ["May I use it at work?", "Yes, and for your clients. You may read, change and share it, but not offer it to others as a commercial product that competes with this one. What counts is the text of the license."],
    ],
  },

  term: {
    head: "Talk to it",
    text: "A terminal, as it should be: it answers, and it keeps nothing.",
    label: "Type a command",
    hello: "you are root. type help, or press one below.",
    unknown: "no such command. there are no orders here either. try help.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. you wrote the plan.",
      sudo: "no masters. you never needed it.",
      ra: "ra blinked. it saw you.",
      stop: "everything stopped. type stop again to go on.",
      go: "everything goes on.",
      play: "follow the lit task.",
      hub: "type there. see what the hub gets.",
      guide: "every step is written down.",
      lang: "no borders. type lang and one of these:",
    },
  },

  setup: {
    head: "Set it up yourself",
    text: "The cloud version is in no app store: you run your own hub and build the phone app yourself. The guide goes through every step.",
    guideLink: "Open the setup guide",
    stepsHead: "What the setup consists of",
    steps: ["The hub goes onto your server, with one script.", "The phone app is built, signed with a key of your own and put on the phone by cable.", "You type each device's code once, at the computer."],
    needHead: "What you need",
    need: ["The desktop app on your computer", "A phone with Android 12 or newer, and a cable", "A server with Ubuntu 24.04 and 1 GB of memory, and a domain name for the hub"],
    source: "The source of the desktop app, the hub and the phone app is on GitHub, with its guides, under the Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Open the repository",
  },

  foot: { line: "No cookies, no tracking.", license: "License", changes: "What is new", security: "Security" },
};
