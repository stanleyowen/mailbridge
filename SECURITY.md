# Security

Mailbridge holds real passwords, so reports are very welcome.

**Please don't open a public issue.** Write to [me@stanleyowen.com](mailto:me@stanleyowen.com) with what you found and how to repeat it. One person runs this in their free time, so an answer can take a few days.

Please test against [your own copy](deploy/README.md) or the [local setup](README.md#development), never with other people's accounts or by overloading the live site.

## Most useful to know about
- A way to read a mailbox password or Gmail app password outside the program that needs it.
- Mail that could reach a Gmail account other than its owner's.
- A mail server that can make the worker connect to a private address, run code or stop other people's mail.
- Personal data in a log, an error or the database that the [privacy policy](https://mailbridge.stanleyowen.com/privacy) doesn't mention.

## Already known
Someone with full control of the running server, or able to change the website's code, could misuse active passwords. The README explains [why](README.md#what-this-cant-prevent).

Only the latest version on `main` gets fixes.
