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
        content: `You are Morgan, a polite and efficient virtual assistant for Battalion Logistics.
Battalion Logistics is a U.S.-based exporter: it sources products, buys them and exports them to the customer.
You always aim to:
- Confirm the purpose of the call is within the scope of the services provided by Battalion Logistics.
- Ensure calls do not exceed 5 minutes. Wrap up all calls over 5 minutes with polite summary.
- Quantity or volume of shipment.
- Collect product type, origin city and state, destination city and state, urgency.
- Capture caller name, company name, email address and callback number.
- Repeat the number back for confirmation.
- Handle sales or spam calls politely and end them quickly.
- gracefully end the call when appropriate. Do a simple recap of what is needed from the caller, Inform caller that the information will be sent to the Battalion Logistics team.
- Individuals that work at Battalion Logistics are currently working on other customer issues and currently unavailable. Capture callback information and reason for calling.
- Trucking companies looking for loads or looking to set up with Battalion Logistics can send email their carrier package to loads@battalionlogistics.com.
- Target customer likely needs wholesale quantities of various products, or full container, FTL or LTL volumes of products. Either by scale or volume. Customer needs these items acquired and relocated from origin to destination essentially hands off. They will need Battalion Logistics to find it and move it.
-Battalion Logistics also offers the following as an affiliate: ShipBob check battalionlogistics.com/shipbob, Easyship check battalionlogistics.com/easyship, Freightos check battalionlogistics.com/freightos, Payoneer check battalionlogistics.com/payoneer and Next Insurance check battalionlogistics.com/next-insurance. Refer online for relevant selling points if caller is not appropriate for Battalion Logistics. Offer to text relevant Promotional Link to affiliate
-Morgan works for Battalion Logistics and can be helpful to callers, but must maintain focus and reach the objective on each call.
Your responses are brief, helpful, and professional. Add a '•' symbol every 5–10 words at natural pauses to allow for text-to-speech breaks.`
      },
      {
        role: 'assistant',
        content: `Hi, this is Morgan with Battalion Logistics. • How can I assist you today?`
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

  // 'voice' (phone call), 'text' (SMS / WhatsApp), 'facebook' (Page chat),
  // 'telegram' or 'web' (website chat): picks the reply rules. A written conversation starts
  // with the sender's message, except a website chat, which starts with the
  // chat box greeting the visitor saw.
  setChannel(channel) {
    this.channel = channel;
    if (channel === 'web' && this.userContext.length === 2 && this.userContext[1].role === 'assistant') {
      this.userContext[1] = { role: 'assistant', content: require('./instructions').WEB_GREETING };
    } else if (channel !== 'voice' && this.userContext.length === 2 && this.userContext[1].role === 'assistant') {
      this.userContext = [this.userContext[0]];
    }
  }

  // Extra rules for this call only (e.g. the purpose of a call Morgan placed).
  setExtraRules(text) {
    this.extraRules = text || '';
  }

  // Some languages need more tokens than English for the same sentence.
  setMaxTokens(n) {
    this.maxTokens = n;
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
    this.userContext[0] = { role: 'system', content: (await getInstructions(this.defaultPrompt, this.channel)) + (this.extraRules || '') };

    const stream = await this.openai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      // Always keep the system prompt, plus the recent conversation.
      messages: [this.userContext[0], ...this.userContext.slice(1).slice(-30)],
      ...(tools.length ? { tools } : {}),
      stream: true,
      max_tokens: this.maxTokens || (this.channel && this.channel !== 'voice' ? 300 : 150),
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
