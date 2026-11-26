
import asyncio
import json
import os
import sys

from dotenv import load_dotenv
from google import genai
from google.genai import types
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

load_dotenv()

api_key = os.getenv("GEMINI_API_KEY")

if not api_key:
    raise ValueError("GEMINI_API_KEY is missing from .env")

gemini = genai.Client(api_key=api_key)


async def main():
    server_params = StdioServerParameters(
        command=sys.executable,
        args=["server.py"],
    )

    try:
        async with stdio_client(server_params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()

                mcp_tools = await session.list_tools()

                print("Connected to MCP server!")
                print("Available tools:")

                declarations = []

                for tool in mcp_tools.tools:
                    print(f"- {tool.name}")

                    declarations.append(
                        types.FunctionDeclaration(
                            name=tool.name,
                            description=tool.description or "",
                            parameters_json_schema=tool.inputSchema,
                        )
                    )

                tool_config = types.GenerateContentConfig(
                    tools=[types.Tool(function_declarations=declarations)],
                    temperature=0,
                )

                print("\nAsk about your expenses. Type 'exit' to quit.")

                while True:
                    question = input("\nYou: ").strip()

                    if question.lower() == "exit":
                        break

                    if not question:
                        continue

                    contents = [
    "You are an intelligent AI financial assistant. "
    "Analyze expense data returned by MCP tools and provide "
    "clear, practical spending insights and recommendations. "
    "Never invent expense amounts or financial data. "
    "Base recommendations only on the retrieved data."
    ,question]

                    try:
                        for _ in range(5):
                            response = await gemini.aio.models.generate_content(
                                model="gemini-3.5-flash-lite",
                                contents=contents,
                                config=tool_config,
                            )

                            if not response.candidates:
                                print("\nGemini returned no response.")
                                break

                            model_content = response.candidates[0].content
                            contents.append(model_content)

                            function_calls = [
                                part.function_call
                                for part in (model_content.parts or [])
                                if part.function_call
                            ]

                            if not function_calls:
                                print(
                                    "\nGemini:",
                                    response.text or "No text response.",
                                )
                                break

                            for call in function_calls:
                                print(f"Calling MCP tool: {call.name}")

                                result = await session.call_tool(
                                    call.name,
                                    arguments=dict(call.args or {}),
                                )

                                result_text = "\n".join(
                                    item.text
                                    for item in result.content
                                    if hasattr(item, "text")
                                )

                                if result.isError:
                                    result_text = (
                                        "Tool error: " + result_text
                                    )

                                contents.append(
                                    types.Content(
                                        role="user",
                                        parts=[
                                            types.Part.from_function_response(
                                                name=call.name,
                                                response={
                                                    "result": result_text
                                                },
                                            )
                                        ],
                                    )
                                )
                        else:
                            print(
                                "\nGemini reached the tool-call limit. "
                                "Please try a simpler question."
                            )

                    except Exception as e:
                        print(f"\nRequest failed: {e}")

    finally:
        await gemini.aio.aclose()


if __name__ == "__main__":
    asyncio.run(main())
