# DrAi (Health)
An AI-powered healthcare assistant that helps users describe symptoms, organize health details, and get clear, structured guidance. It also keeps conversation history so users can continue later and optionally maintain a simple health log.

## Why I built this
When people feel unwell, they usually search random things online or delay care because they do not know how to explain what they are feeling. DrAi is meant to make that first step easier by asking the right follow-up questions, organizing details, and helping users prepare for a doctor visit, while always encouraging professional medical care when needed.

## What it does
- Chat-based symptom intake and follow-ups (duration, severity, triggers, meds, history)
- Structured responses focused on next steps and clarity
- Conversation history so users can continue where they left off
- Optional symptom and notes logging
- Backend APIs to keep AI logic and safety rules centralized
- Privacy-first setup with environment variables and secrets kept out of the repo

## Key features
- Multi-turn chat flow for health questions
- Follow-up questioning to reduce missing info
- Session history and search-friendly structure
- Optional offline-friendly usage (if enabled in your app logic)
- Clear medical safety messaging and escalation guidance

## Architecture
<p align="center">
  <img src="assets/1000091485.jpg" alt="Architecture" width="900">
</p>


## Security & Compliance
### Healthcare Data Protection
- HIPAA compliance considerations
- End-to-end encryption for sensitive data
- User consent management
- Data anonymization for analytics
- Audit logging for all health data access

### Authentication & Authorization
- OAuth 2.0 with PKCE for secure token exchange
- JWT tokens with automatic refresh
- Role-based access control
- Session validation on every API request

### Privacy Features
- No sensitive data logging in production
- Environment variable protection
- HTTPS enforcement in production
- Input validation and sanitization


## Tech stack
Update this section to match your code if needed.
- App: React Native (Expo), TypeScript
- Backend: FastAPI or Node.js (Express)
- Database: Supabase (PostgreSQL)
- AI: OpenAI or Gemini (via backend)
- Optional: pgvector or similar for memory and retrieval

## Quick start

### Prerequisites
- Git
- Node.js 18+ and npm
- If your backend is Python: Python 3.10+ and pip/venv
- A Supabase project (Postgres)
- An AI provider API key (OpenAI or Gemini), depending on what your backend uses
- iOS Simulator or Android Emulator (optional, if running mobile locally)

## Install frontend dependencies
- npm install
- cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

## Backend environment
## Supabase
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY

## Server
PORT=8000
NODE_ENV=development

## AI Provider
OPENAI_API_KEY=YOUR_OPENAI_KEY
# or use Gemini
GEMINI_API_KEY=YOUR_GEMINI_KEY

## Security
JWT_SECRET=replace_with_a_long_random_secret
CORS_ORIGINS=http://localhost:8081,http://localhost:3000

### Run the project
## Frontend 
- npm start - Start Expo development server
- npm run ios - Run iOS simulator
- npm run android - Run Android emulator
- npm run web - Run web version
- npm run build - Build for production

## Backend:
- npm run dev - Development with nodemon
- npm run build - Compile TypeScript
- npm start - Run production server
- npm test - Run test suite

## Link: https://drai-ovag.onrender.com/



