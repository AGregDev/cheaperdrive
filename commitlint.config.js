// Conventional Commits for every commit message, checked by the commit-msg
// hook in lefthook.yml.
export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    // Bodies in this repository are unwrapped paragraphs, one line each
    // (up to about 260 characters), so the 100-character limit is off.
    "body-max-line-length": [0],
  },
};
