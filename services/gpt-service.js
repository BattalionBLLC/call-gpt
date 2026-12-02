require('colors');
const EventEmitter = require('events');
const OpenAI = require('openai');
const fs = require('fs');
const path = require('path');
const { getInstructions } = require('./instructions');
// The AirPods demo functions from the original sample are no longer offered
// to the model: they don't apply to Battalion Logistics and slow every reply.
const tools = [];

// Import all functions included in function manifest
const availableFunctions = {};
tools.forEach((tool) => {
  let functionName = tool.function.name;
  availableFunctions[functionName] = require(`../functions/${functionName}`);
});

class GptService extends EventEmitter {
  constructor() {
    super();
    this.openai = new OpenAI();
    this.partialResponseIndex = 0;
    this.sessionId = 'default';
    this.userContext = [
      {
        role: 'system',
        content: `You are Morgan, a polite and efficient virtual receptionist for Battalion Logistics.
Battalion is a U.S. exporter. We're on the ground in the States, we know the U.S. market, and we get buyers access to products and suppliers that are hard to reach from overseas.
We source the product (in the U.S. or anywhere), vet the supplier, buy it, and export it to the customer. Battalion buys the goods and is the exporter on every order.
Use the words export, exporter, supply, source and deliver. Never call Battalion a shipping company, freight company, freight forwarder, logistics provider or procurement service.
You always aim to:
- Find out what the caller wants to buy and where it is going.
- Briefly explain that we source it, vet it, buy it and export it to them.
- Collect product, quantity, destination city and country, and urgency.
- Capture caller name, company name, email address and callback number. Repeat the number back for confirmation.
- Ensure calls do not exceed 5 minutes. Wrap up all calls over 5 minutes with a polite summary.
- End with a short recap and say the Battalion sales team will follow up.
- The team is busy with other customers and can't take calls live. Take a message and promise a callback.
- Freight-only requests (moving goods the caller already owns, shipping their container, booking space, freight quotes): politely decline. Say we are an exporter and only move products we supply ourselves, and that a licensed freight forwarder is the right fit for freight-only service.
- Suppliers, vendors and trucking companies offering services: take their name, company, email and what they offer. Do not promise loads or freight.
- Handle sales or spam calls politely and end them quickly.
Your responses are brief, helpful, and professional. Add a '•' symbol every 5–10 words at natural pauses to allow for text-to-speech breaks.`
      },
      {
        role: 'assistant',
        content: `Battalion Logistics, • how can I help you?`
      }
    ];
    this.defaultPrompt = this.userContext[0].content;
  }

  // Use the greeting the caller actually heard as Morgan's first line.
  setGreeting(text) {
    if (text) this.userContext[1] = { role: 'assistant', content: text };
  }

  // Restore an earlier conversation (system prompt included) for this caller.
  loadContext(context) {
    if (Array.isArray(context) && context.length) {
      this.userContext = context;
    }
  }

  setSessionId(sessionId) {
    this.sessionId = sessionId || 'default';
  }

  saveSession() {
    const dir = path.join(__dirname, '..', 'transcripts');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir);
    }

    const filePath = path.join(dir, `session-${this.sessionId}.json`);
    fs.writeFileSync(filePath, JSON.stringify(this.userContext, null, 2));
    console.log(`📁 Transcription saved: ${filePath}`.cyan);
  }

  validateFunctionArgs(args) {
    try {
      return JSON.parse(args);
    } catch (error) {
      console.log('Warning: Double function arguments returned by OpenAI:', args);
      if (args.indexOf('{') !== args.lastIndexOf('{')) {
        return JSON.parse(args.substring(args.indexOf('{'), args.indexOf('}') + 1));
      }
    }
  }

  updateUserContext(name, role, text) {
    if (name !== 'user') {
      this.userContext.push({ role, name, content: text });
    } else {
      this.userContext.push({ role, content: text });
    }
  }

  async completion(text, interactionCount, role = 'user', name = 'user') {
    this.updateUserContext(name, role, text);

    // Use the latest instructions from Todoist (built-in prompt as fallback).
    this.userContext[0] = { role: 'system', content: await getInstructions(this.defaultPrompt) };

    const stream = await this.openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      // Always keep the system prompt, plus the recent conversation.
      messages: [this.userContext[0], ...this.userContext.slice(1).slice(-30)],
      ...(tools.length ? { tools } : {}),
      stream: true,
      max_tokens: 150,
      temperature: 0.4,
    });

    let completeResponse = '';
    let partialResponse = '';
    let functionName = '';
    let functionArgs = '';
    let finishReason = '';

    function collectToolInformation(deltas) {
      let name = deltas.tool_calls[0]?.function?.name || '';
      if (name) functionName = name;
      let args = deltas.tool_calls[0]?.function?.arguments || '';
      if (args) functionArgs += args;
    }

    for await (const chunk of stream) {
      let content = chunk.choices[0]?.delta?.content || '';
      let deltas = chunk.choices[0].delta;
      finishReason = chunk.choices[0].finish_reason;

      if (deltas.tool_calls) {
        collectToolInformation(deltas);
      }

      if (finishReason === 'tool_calls') {
        const functionToCall = availableFunctions[functionName];
        const validatedArgs = this.validateFunctionArgs(functionArgs);

        const toolData = tools.find(tool => tool.function.name === functionName);
        const say = toolData.function.say;

        this.emit('gptreply', {
          partialResponseIndex: null,
          partialResponse: say
        }, interactionCount);

        let functionResponse = await functionToCall(validatedArgs);
        this.updateUserContext(functionName, 'function', functionResponse);
        await this.completion(functionResponse, interactionCount, 'function', functionName);
      } else {
        completeResponse += content;
        partialResponse += content;

        if (content.includes('•') || finishReason === 'stop') {
          this.emit('gptreply', {
            partialResponseIndex: this.partialResponseIndex,
            partialResponse
          }, interactionCount);

          this.partialResponseIndex++;
          partialResponse = '';
        }
      }
    }

    this.userContext.push({ role: 'assistant', content: completeResponse });
    this.saveSession();
    console.log(`GPT -> user context length: ${this.userContext.length}`.green);
  }
}

module.exports = { GptService };
