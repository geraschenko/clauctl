Session files (and maybe SDK stream?) have thinking messages with a signature but no text. These are thinking tokens that anthropic has effectively encrypted so that people can't do distillation of their models. I had a session where opus 5.5 presented a problem and options within that unavailable thinking block and expected me to answer, which was super confusing.
See in `clauctl format tree /home/anton/.claude/projects/-home-anton-git-geraschenko-task-graph/ba00041e-1012-45aa-92da-96bbf50995e7.jsonl --filter all`:

⎘ bca6f606 token_usage: 89500/180000; 90500 remaining 79
· 629bbf71 [thinking]
· dc89b8d6 [thinking] Confirmed the gap: line-follower reads 1 MiB per turn via setImmediate, … 355
▸ fec84988 [Edit: ~/git/geraschenko/skills/docs/component-pattern.md] 1.2k
▸ 8edcb185 [Edit: ~/git/geraschenko/skills/docs/component-pattern.md] 439
⤷ c9631945 Edit: ok 166
⤷ 9312ee96 Edit: ok 166
⎘ 09c6d659 token_usage: 94446/180000; 85554 remaining 79
· f4e8a270 [thinking]
● d4d170a2 I edited `component-pattern.md` in the skills repo; it isn't committed. - **Contra… 1.0k
❯ e18ec129 Let's do this as a side conversation (i.e. I'll rewind to this point after we resol… 269
⎘ f0984733 token_usage: 95045/180000; 84955 remaining 79
· 1daf7f4d [thinking]
● 176f64fd You didn't see them because I wrote them just before the doc edits, and that tex… 3.5k

In this case message 629bbf71, which has a bunch of opaque thinking is completely missing from the TUI. I think I'd like to be able display it so that the user knows that the hidden thinking is happening. I remember looking at session files in the past where the thinking text wasn't scrubbed and the signatures were present (or something like that), and my recollection is that the size of the "signature" field proportional to the size of the actual thinking, i.e. the signature is some kind of encryption of the actual text. This means that we could display this as "[thinking 432 bytes]" or something like that. Actually, the usage fields of these entries has the information we need about how much thinking is happening:

```
"usage": {
  "input_tokens": 2,
  "cache_creation_input_tokens": 2219,
  "cache_read_input_tokens": 89379,
  "output_tokens": 2846,
  "output_tokens_details": {
    "thinking_tokens": 2045
  },
  "server_tool_use": {
    "web_search_requests": 0,
    "web_fetch_requests": 0
  },
  "service_tier": "standard",
  "cache_creation": {
    "ephemeral_1h_input_tokens": 2219,
    "ephemeral_5m_input_tokens": 0
  },
  "inference_geo": "global",
  "iterations": [
    {
      "input_tokens": 2,
      "output_tokens": 2846,
      "cache_read_input_tokens": 89379,
      "cache_creation_input_tokens": 2219,
      "cache_creation": {
        "ephemeral_5m_input_tokens": 0,
        "ephemeral_1h_input_tokens": 2219
      },
      "type": "message",
      "model": null
    }
  ],
  "speed": "standard"
}
```
