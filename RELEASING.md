# Releasing svesta

Releases are made by two GitHub Actions workflows. You never edit the version by hand.

1. **Prepare release** ([`prepare-release.yml`](.github/workflows/prepare-release.yml)). In the repository's **Actions** tab, choose _Prepare release_ → _Run workflow_ and pick `patch`, `minor` or `major`. It:
   1. checks that `package.json` is at the version npm has;
   2. checks the bump is allowed (see below), and stops if it is too small;
   3. bumps `package.json`;
   4. formats `README.md`, regenerates the docs page from it and rebuilds the docs site in `docs/`, so the site shows the new version;
   5. runs `check`, `lint` and `test`;
   6. opens a **Release vX.Y.Z** pull request. Its description has the compatibility report.
2. **Publish** ([`publish.yml`](.github/workflows/publish.yml)). Merging the release pull request starts it. It checks the bump again, runs the checks, publishes to npm with provenance, then tags `vX.Y.Z` and creates the GitHub Release with generated notes. GitHub Pages serves `docs/` from `main`, so the docs site updates at the same time.

## Which bump is allowed

`scripts/release-check.mjs` works out the smallest bump the changes since the last release allow. You can always choose a bigger one, never a smaller one. It looks at:

| Check                                                                                 | Smallest bump                   |
| ------------------------------------------------------------------------------------- | ------------------------------- |
| Only documentation (`*.md`, `docs/`, `src/routes/`, `static/`) and formatting changed | patch (nothing else is checked) |
| An export of the last release was removed                                             | major                           |
| An export's type changed so that existing code may not compile (see below)            | major                           |
| A commit since the last release is marked breaking                                    | major                           |
| A test from the last release fails against the new code                               | major                           |
| New exports were added                                                                | minor                           |
| None of the above                                                                     | patch                           |

You can run it locally, which downloads the last release from npm to compare:

```bash
node scripts/release-check.mjs --bump minor
```

### Types

The public types of the last release (from npm) and the current code (built with `svelte-package`) are compared export by export:

- **Values** (functions, `Transport`, components): the new one must be usable wherever the old one was.
- **Types** (interfaces, type aliases) are checked both ways: as **output**, values the library returns must still fit code typed with the old type; as **input**, values users build with the old type must still be accepted.

So a type change that is safe for callers but breaks code implementing the type (a mock `Store`, say) still counts as major.

### Marking a change breaking

Not every breaking change shows in the types or the old tests. Mark such a commit with a line in its message:

```text
BREAKING: instance({ beforeSend }) no longer changes the shared transport
```

A conventional-commit subject with `!` (e.g. `feat(store)!: ...`) works too.

### Accepting a reported change

If the check reports a change you have decided is not breaking in practice, record it in `.release/compat-exceptions.json`, keyed by the last release's version so it stops applying after the next release. The file is reviewed like any other change:

```json
{
	"1.0.4": {
		"api": [{ "export": "Store", "check": "input", "reason": "Why this is safe" }],
		"tests": [{ "name": "Full test name from the report", "reason": "Why this is safe" }]
	}
}
```

`check` is `value`, `output` or `input`, as shown in the report.

## The docs page

`src/routes/+page.md` is generated from `README.md` (`pnpm docs:sync`, also run by `pnpm build`). Edit `README.md` only. `pnpm lint` fails if the page is out of date.

## One-time setup

- **npm:** on npmjs.com, svesta → Settings → Trusted publishing: add GitHub Actions, repository `steveesamson/svesta`, workflow `publish.yml`.
- **GitHub:** Settings → Actions → General → turn on _Allow GitHub Actions to create and approve pull requests_.

## If something fails

- **Prepare release failed:** nothing was published. Fix the cause and run it again. If it got as far as pushing a `release/vX.Y.Z` branch, delete that branch (or its pull request) first.
- **Publish failed before publishing:** fix the cause on `main`, then run _Publish to npm_ by hand from the Actions tab.
- **Published, but the GitHub Release is missing:** run _Publish to npm_ by hand. It skips publishing a version npm already has and creates the missing tag and Release at the current `main` commit.
