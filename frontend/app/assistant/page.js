
"use client";

import { useState } from "react";

export default function Assistant() {
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const [messages, setMessages] = useState([
    {
      role: "assistant",
      text: "Hello! I'm your AI Expense Assistant. Ask me anything about your expenses and spending habits.",
    },
  ]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!message.trim() || loading) return;

    const userMessage = message;

    setMessages((previous) => [
      ...previous,
      { role: "user", text: userMessage },
    ]);

    setMessage("");
    setLoading(true);

    try {
      const response = await fetch("http://127.0.0.1:8000/ask", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          question: userMessage,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to get AI response");
      }

      const data = await response.json();

      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          text: data.answer,
        },
      ]);
    } catch (error) {
      setMessages((previous) => [
        ...previous,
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
      <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
        AI Expense Assistant
      </h1>

      <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
        Chat with Gemini AI about your financial activities.
      </p>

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
