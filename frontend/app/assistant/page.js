"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { authFetch, getUserStorageKey } from "../lib/auth";
import { useToast } from "../components/ToastProvider";

const CHAT_STORAGE_KEY = "expenseai_chat_history";
const CHAT_EVENT = "expenseai-chat-change";

const INITIAL_MESSAGES = [
  {
    role: "assistant",
    text: "Hello! I'm your AI Expense Assistant. Ask me anything about your expenses and spending habits.",
  },
];

let cachedKey = null;
let cachedRaw = null;
let cachedMessages = INITIAL_MESSAGES;

function subscribeChat(callback) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener(CHAT_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(CHAT_EVENT, callback);
  };
}

function getChatSnapshot() {
  if (typeof window === "undefined") return INITIAL_MESSAGES;
  try {
    const key = getUserStorageKey(CHAT_STORAGE_KEY);
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      cachedKey = key;
      cachedRaw = null;
      cachedMessages = INITIAL_MESSAGES;
      return INITIAL_MESSAGES;
    }
    if (key === cachedKey && raw === cachedRaw) {
      return cachedMessages;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      cachedKey = key;
      cachedRaw = raw;
      cachedMessages = parsed;
      return cachedMessages;
    }
  } catch {
    // Ignore malformed storage
  }
  return INITIAL_MESSAGES;
}

function getServerChatSnapshot() {
  return INITIAL_MESSAGES;
}

function writeChatMessages(nextMessages) {
  if (typeof window === "undefined") return;
  try {
    const key = getUserStorageKey(CHAT_STORAGE_KEY);
    const serialized = JSON.stringify(nextMessages);
    cachedKey = key;
    cachedRaw = serialized;
    cachedMessages = nextMessages;
    window.localStorage.setItem(key, serialized);
    window.dispatchEvent(new Event(CHAT_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export default function Assistant() {
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef(null);
  const toast = useToast();

  const messages = useSyncExternalStore(
    subscribeChat,
    getChatSnapshot,
    getServerChatSnapshot
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, loading]);

  const handleClearChat = () => {
    if (loading) return;
    writeChatMessages(INITIAL_MESSAGES);
    toast.info("Chat history cleared.");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!message.trim() || loading) return;

    const userMessage = message.trim();
    const historyToSend = messages.slice(1).slice(-10);
    const updatedWithUser = [
      ...messages,
      { role: "user", text: userMessage },
    ];

    writeChatMessages(updatedWithUser);
    setMessage("");
    setLoading(true);

    try {
      const response = await authFetch("/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          question: userMessage,
          history: historyToSend,
        }),
      });
      if (response.status === 401) return;

      if (!response.ok) {
        throw new Error("Failed to get AI response");
      }

      const data = await response.json();

      writeChatMessages([
        ...updatedWithUser,
        {
          role: "assistant",
          text: data.answer,
        },
      ]);
    } catch {
      toast.error("Failed to get AI response.");
      writeChatMessages([
        ...updatedWithUser,
        {
          role: "assistant",
          text: "Sorry, something went wrong. Please check whether the backend server is running.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col bg-gray-100 p-4 sm:p-6 md:min-h-screen lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
            AI Expense Assistant
          </h1>

          <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
            Chat with Gemini AI about your financial activities.
          </p>
        </div>

        {messages.length > 1 && (
          <button
            type="button"
            onClick={handleClearChat}
            disabled={loading}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-100 disabled:opacity-50"
          >
            Clear Chat
          </button>
        )}
      </div>

      <div className="mt-4 flex flex-1 flex-col rounded-xl bg-white p-4 shadow-sm sm:mt-8 sm:p-6">
        <div className="flex-1 space-y-4 overflow-y-auto sm:space-y-5">
          {messages.map((item, index) => (
            <div
              key={index}
              className={`flex ${
                item.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-[90%] whitespace-pre-wrap rounded-xl p-3 text-sm sm:max-w-[75%] sm:p-4 sm:text-base ${
                  item.role === "user"
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100 text-gray-800"
                }`}
              >
                {item.text}
              </div>
            </div>
          ))}

          {loading && (
            <div className="text-sm text-gray-500">
              Gemini is thinking...
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <form
          onSubmit={handleSubmit}
          className="mt-4 flex gap-2 border-t pt-4 sm:mt-6 sm:gap-3 sm:pt-5"
        >
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ask about your expenses..."
            disabled={loading}
            className="min-w-0 flex-1 rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500 disabled:bg-gray-100 sm:text-base"
          />

          <button
            type="submit"
            disabled={loading || !message.trim()}
            className="shrink-0 rounded-lg bg-blue-600 px-4 py-3 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:px-6 sm:text-base"
          >
            {loading ? "Sending..." : "Send"}
          </button>
        </form>
      </div>
    </div>
  );
}
