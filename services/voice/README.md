# TradeFlow Voice — local preview
Use a development database and sample customers only. Start the standalone Compose project from the repository root.

    docker compose -p tradeflow-voice-dev -f compose.voice.yml up -d --build
    curl -f http://127.0.0.1:8767/health
    NEXT_PUBLIC_VOICE_QUOTES=1 npm run dev

The first build downloads small.en. Run Next.js on the host. The voice service listens only on loopback, accessible to other local processes. Do not publish the port. The app uses its normal business access check. Development mode enables same-origin microphone permission throughout the site to support client-side navigation. Only the quotation builder renders the recorder. Production stays disabled.

Open /dashboard/quotes/new using localhost, select a test customer and type a saved service with its catalogue price, e.g. "2 taps at R350 each". Press Match services. Test a different price and an ambiguous quantity first. Neither should offer replacement. Then try dictating the matching service. Check the transcript, confirm the replacement and verify the total. No automatic quote save. Discard before submitting if testing with live data. If an item fails to match, edit the transcript or use the manual form. Missing custom services and price overrides are intentionally unsupported.

Run npm run typecheck and npm run lint locally. Optional backend checks in a separate Python environment with requirements.txt, numpy and httpx installed: python services/voice/test_voice.py. These simulate model output. Real-device smoke tests remain necessary.

Stop the Next dev server and restart without the flag to hide the feature. Stop the local voice service with:

    docker compose -p tradeflow-voice-dev -f compose.voice.yml down

No database migrations. Audio is processed in memory. The voice service accepts one inference at a time and responds 429 when busy. The recogniser can mishear amounts. Always review. No production configuration is included.
