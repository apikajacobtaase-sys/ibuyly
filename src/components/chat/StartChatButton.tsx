 "use client";

import { useState } from "react";
import { Loader2, MessageCircle } from "lucide-react";
import ChatBox from "@/components/chat/ChatBox";

interface Props {
  offerId: string;
  productName: string;
}

export default function StartChatButton({ offerId, productName }: Props) {
  const [isLoading, setIsLoading] = useState(false);
  const [conversation, setConversation] = useState<{
    id: string;
    messages: any[];
  } | null>(null);

  const handleStart = async () => {
    setIsLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offerId,
          content: `Hi, I'm interested in ${productName}. Is it available?`,
        }),
      });

      const result = await res.json();

      if (!res.ok) {
        throw new Error(result.error || "Failed to start conversation.");
      }

      setConversation({
        id: result.conversationId,
        messages: result.message ? [result.message] : [],
      });
    } catch (error) {
      alert(error instanceof Error ? error.message : "Network error.");
    } finally {
      setIsLoading(false);
    }
  };

  if (conversation) {
    return (
      <div className="mt-4 h-80">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-800">
          <MessageCircle className="h-4 w-4" />
          Conversation with this store
        </div>
        <ChatBox
          conversationId={conversation.id}
          initialMessages={conversation.messages}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleStart}
      disabled={isLoading}
      className="flex w-full items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white py-2.5 text-xs font-semibold text-gray-800 transition hover:bg-gray-50 disabled:opacity-50"
    >
      {isLoading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Starting...
        </>
      ) : (
        <>
          <MessageCircle className="h-4 w-4" />
          Start Conversation
        </>
      )}
    </button>
  );
}