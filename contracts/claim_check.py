# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }
from genlayer import *
import json


class ClaimCheck(gl.Contract):
    entries: DynArray[str]

    def __init__(self):
        pass

    @gl.public.write
    def check_claim(self, claim: str) -> None:
        clean_claim = claim.strip()[:280]
        if not clean_claim:
            raise ValueError("Claim cannot be empty")

        sender = gl.message.sender_address.as_hex

        def judge() -> str:
            prompt = f"""You are a careful fact-checker.
Claim: "{clean_claim}"
Reply ONLY with valid JSON: {{"verdict": "TRUE" | "FALSE" | "UNCERTAIN", "reason": "<one concise sentence>"}}"""
            out = gl.nondet.exec_prompt(prompt)
            out = out.replace("```json", "").replace("```", "").strip()
            start = out.find("{")
            end = out.rfind("}")
            if start != -1 and end != -1 and end > start:
                out = out[start : end + 1]
            try:
                data = json.loads(out)
            except Exception:
                return json.dumps(
                    {
                        "verdict": "UNCERTAIN",
                        "reason": "Unable to parse validator model output as JSON.",
                    },
                    sort_keys=True,
                )

            verdict = str(data.get("verdict", "UNCERTAIN")).upper().strip()
            if verdict not in ("TRUE", "FALSE", "UNCERTAIN"):
                verdict = "UNCERTAIN"
            reason = str(data.get("reason", "")).strip()[:240] or "No explanation provided."
            return json.dumps(
                {"verdict": verdict, "reason": reason},
                sort_keys=True,
            )

        result = gl.eq_principle.prompt_comparative(
            judge,
            principle="The 'verdict' field must be identical. The 'reason' may differ in wording.",
        )
        d = json.loads(result)
        self.entries.append(
            json.dumps(
                {
                    "claim": clean_claim,
                    "verdict": d["verdict"],
                    "reason": d["reason"],
                    "by": sender,
                }
            )
        )

    @gl.public.view
    def get_claims(self) -> str:
        recent = self.entries[-50:]
        items = [json.loads(e) for e in recent]
        items.reverse()
        return json.dumps(items)
