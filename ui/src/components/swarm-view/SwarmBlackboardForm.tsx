import { useState } from "react";
import { Button } from "@moonwitness/ui/components/button";
import { Input } from "@moonwitness/ui/components/input";
import type { PostAction } from "./helpers";

interface Props {
  readonly busy: boolean;
  readonly onAction: PostAction;
}

export function SwarmBlackboardForm({ busy, onAction }: Props) {
  const [messageText, setMessageText] = useState("");

  return (
    <form
      style={{ display: "flex", gap: "0.5rem", marginBottom: "0.85rem" }}
      onSubmit={(e) => {
        e.preventDefault();
        const txt = messageText.trim();
        if (!txt) return;
        setMessageText("");
        onAction("Post message", "/api/swarm/post", { agent: "owner", text: txt });
      }}
    >
      <Input
        placeholder="Post message to swarm board (e.g. @all status check or @worker verify)..."
        value={messageText}
        onChange={(e) => setMessageText(e.target.value)}
      />
      <Button size="sm" variant="default" type="submit" disabled={busy || !messageText.trim()}>
        Post #seq
      </Button>
    </form>
  );
}
