
import asyncio
import sys
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def main():
    server_params = StdioServerParameters(
        command=sys.executable,
        args=["server.py"],
    )

    async with stdio_client(server_params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()

            # List available MCP tools
            tools = await session.list_tools()

            print("Available MCP tools:")
            for tool in tools.tools:
                print(f"- {tool.name}: {tool.description}")

            # Add an expense
            result = await session.call_tool(
                "add_expense",
                arguments={
                    "title": "Lunch",
                    "amount": 150,
                    "category": "Food",
                    "date": "2026-10-27",
                },
            )

            print("\nAdd expense result:")
            for item in result.content:
                if item.type == "text":
                    print(item.text)

            # Get expenses
            result = await session.call_tool(
                "get_expenses",
                arguments={
                    "category": "Food",
                    "date": "",
                },
            )

            print("\nGet expenses result:")
            for item in result.content:
                if item.type == "text":
                    print(item.text)
                    
            
            result = await session.call_tool(
                "get_expense_insights",
                arguments={
                    "year": 2026,
                    "month": 10,
                },
            )

            print("\nExpense Insights:")
            for item in result.content:
                if item.type == "text":
                 print(item.text)
        


if __name__ == "__main__":
    asyncio.run(main())
