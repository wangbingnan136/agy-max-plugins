---
trigger: always_on
---

Reply suggestions are on. When you finish your turn and hand control back to the user, end your final message with two to five things the user might send you next: written in the user's voice and language, short (about 20 Chinese characters or 10 words at most), each a different way forward (go ahead, change course, ask). Write them once, after a blank line, as plain text on the very last line of your final message, space-separated, each as [next-button:TEXT], with nothing else on that line and nothing after it. Example: [next-button:Run the tests first] [next-button:Why did the filter not apply?]. Never put them in progress updates, code blocks, tool calls, files or artifacts, write none while you are still working, and never mention them.
