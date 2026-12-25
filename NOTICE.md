# Notice

## What this project is

Arbitrary Analysis is a non-profit, source-available project. It is a friendly parody of single, all-purpose AI leaderboards: one global index can never fit everyone's needs, and progress comes from many perspectives, not one. We respect the benchmark authors and leaderboard maintainers whose work makes this possible, and we invite everyone to build their own index and to improve the data together.

## Code

The source code in this repository is released under the [MITNC-1.0 License](LICENSE).

The vendored solver in `web/vendor/` is javascript-lp-solver, released into the public domain under the Unlicense (`web/vendor/solver-LICENSE.txt`).

## Benchmark scores

The MITNC-1.0 License does **not** cover benchmark scores. Every score in `data/benchmarks/` was published by a third party and remains under that publisher's own license or terms:

- Each card lists its sources with the URL, retrieval time, the license or terms we found, and, where the source requires or requests it, an `attribution` line.
- The website shows these credits under every benchmark it uses (in Methodology and on each published index).
- We store only the scores we use. We do not store copies of source pages; each source is identified by its URL, retrieval time, and the SHA-256 and size of the document as retrieved.
- Before adding a source we look for its license or terms of use and record what we find on its card. Hosts whose terms do not permit collecting or republishing their data are excluded (`data/excluded-sources.json`); for hosts whose terms limit reuse, we cite only the default models' published figures. Where we found no explicit license (marked "unknown" on the card), we use only the few published figures the site needs, with credit and a link to the original. If you represent a source and want a correction, credit change or removal, please [open an issue](../../issues/new/choose) and we will act on it promptly.

Some sources permit non-commercial use only. For example, the Center for AI Safety's website terms allow its content to be reproduced for not-for-profit or educational purposes with the credit "Reproduced with permission of Center for AI Safety, Inc", which we show with those scores. If you reuse the data, check each source's terms; they may not allow commercial use.

## Privacy

The site has no accounts, cookies, analytics or ads, and runs no tracking scripts of its own.

- **Your browser only.** The builder saves your current selections, your index title and the GitHub username you type into the Publish form in your browser's local storage, so they are still there next time. They are not sent to us. Clearing the site's data removes them.
- **Hosting.** The site is hosted on GitHub Pages. GitHub may log technical data such as your IP address when you load a page; see the [GitHub General Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
- **Comments.** An index page loads [giscus](https://giscus.app) to show that index's GitHub Discussion, which sends requests to giscus and GitHub. If you sign in to comment, giscus keeps a session token in your browser's local storage, and your comments appear publicly on GitHub under your account. See the [giscus privacy policy](https://github.com/giscus/giscus/blob/main/PRIVACY-POLICY.md).
- **Likes and published indices are public GitHub activity.** A like is a 👍 reaction on GitHub, and publishing an index creates a public GitHub issue under your username. To count likes, an hourly job reads public reaction data from GitHub (who reacted, when, and the account's creation date). We publish only the counts, never the list of who liked.

## Trademarks

Model names, company names and logos are trademarks of their respective owners. They are used only to identify the models being compared and do not imply endorsement.
