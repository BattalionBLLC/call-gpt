const express = require('express');
const app = express();
app.use(express.json());

const { GptService } = require('./services/gpt-service');

app.post('/webhook', async (req, res) => {
  try {
    const userInput = req.body.user_input || '';
    const sessionId = req.body.session_id || 'session-default';

    console.log("USER INPUT:", userInput);
    console.log("SESSION ID:", sessionId);

    const gpt = new GptService();
    gpt.setSessionId(sessionId); // 🆕 enables session memory

    let fullReply = '';

    await new Promise((resolve, reject) => {
      let interactionCount = 1;
      gpt.on('gptreply', (data) => {
        if (data.partialResponse) {
          fullReply += data.partialResponse;
        }
      });

      gpt.completion(userInput, interactionCount).then(resolve, reject);
    });

    return res.json({ say: fullReply || 'Sorry, I didn’t catch that.' });
  } catch (error) {
    console.error('Error in webhook handler:', error);
    return res.status(500).json({ say: 'Sorry, something went wrong.' });
  }
});

// Log stray async errors instead of letting them crash the server mid-call.
process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server is running on port ${PORT}`);
});
