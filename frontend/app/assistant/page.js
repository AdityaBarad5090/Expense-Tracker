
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
    <div className="flex min-h-screen flex-col bg-gray-100 p-8">
      <h1 className="text-3xl font-bold text-gray-800">
        AI Expense Assistant
      </h1>

      <p className="mt-2 text-gray-500">
        Chat with Gemini AI about your financial activities.
      </p>

      <div className="mt-8 flex flex-1 flex-col rounded-xl bg-white p-6 shadow-sm">
        <div className="flex-1 space-y-5 overflow-y-auto">
          {messages.map((item, index) => (
            <div
              key={index}
              className={`flex ${
                item.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-[75%] whitespace-pre-wrap rounded-xl p-4 ${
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
          className="mt-6 flex gap-3 border-t pt-5"
        >
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ask about your expenses..."
            disabled={loading}
            className="flex-1 rounded-lg border border-gray-300 p-3 outline-none focus:border-blue-500 disabled:bg-gray-100"
          />

          <button
            type="submit"
            disabled={loading || !message.trim()}
            className="rounded-lg bg-blue-600 px-6 py-3 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Sending..." : "Send"}
          </button>
        </form>
      </div>
    </div>
  );
}
