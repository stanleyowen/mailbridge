# How Gmail behaves

What we measured with real accounts, because Google doesn't document all of it.

## With Google's permission (import), tested on 2026-12-28
Try it again with `npm run google-proof`.
- An import takes about 2 seconds; 8 at once took 2.7 seconds in total; 20 MB took 6 seconds.
- The same message sent twice within seconds was kept once. Not relied on.
- An import that names a deleted label is refused, so the worker makes the label again and retries.
- A standard spam-test phrase was not caught.
- While the Google project is in Testing, permission ends after 7 days.

## With an app password over IMAP, tested on 2026-12-30
Try it again with `npm run app-password-proof`.
- A message added to a label and then to the inbox becomes one message with both, also after a new login and with a Chinese label.
- The same message sent twice was kept once. Not relied on.
- Small messages take about 0.7 seconds, 25 MB took 32, and the largest message Gmail accepts is 34 MB. Five logins at once worked.
- The date and "already read" are kept.
