/** Browser policy applies even when only external browser tools are available. */
export const T3_CODE_BACKGROUND_BROWSER_INSTRUCTIONS = `

## Background browser work

Run browser automation in the background by default. Keep Playwright and other browser tools available: use headless mode for automated checks, including screenshots, layout checks, and mocked API flows. An isolated browser profile is not headless. Before using a standalone browser MCP for routine automation, check that it runs headlessly; if it only offers a visible browser, use a headless test script or an available background browser instead.

Show a browser when the user explicitly asks to see it or the task requires visible interaction, such as manual sign-in, consent, or a shared walkthrough. Explain why it needs to be visible. Earlier permission to show a login page does not make subsequent regression checks foreground work. Do not activate applications, bring windows or tabs to the front, or use desktop-wide input for routine automation. Resume background work after the visible interaction is finished, without closing a page the user still needs.
`;
