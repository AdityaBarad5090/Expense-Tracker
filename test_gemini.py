from dotenv import load_dotenv
from google import genai
import os

load_dotenv()

client = genai.Client(
    api_key=os.getenv("GEMINI_API_KEY")
)

try:
    response = client.models.generate_content(
        model="gemini-3.1-flash-lite",
        contents="Reply with OK"
    )

    print("Gemini response:", response.text)

except Exception as e:
    print("Gemini error:", e)