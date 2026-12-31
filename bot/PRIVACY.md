# Bluety privacy policy

Bluety is a Reddit Developer Platform (Devvit) app installed on r/bluetube. It answers community questions when a user writes `!bluety` or mentions the bot.

What Bluety processes:

- The text of the comment that calls the bot, and the author's public username.
- The public score of the author's comments and posts in the subreddit where the app is installed, used only to check whether the author has enough subreddit karma to use the AI answer.
- A short-lived cache of that karma value and of handled comment ids in the app's Redis storage.

What Bluety does not do:

- It does not read private messages, email addresses or private account data.
- It does not store comment text beyond the time needed to generate one answer.
- It does not sell or share data with advertisers.

To generate an answer, the comment text is sent through a proxy to an AI model provider. The request contains only the question and a fixed system prompt about bluetube, no Reddit account data.

Contact: open an issue at https://github.com/kaitowicz/bluetube or message the moderators of r/bluetube.
