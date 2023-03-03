
//curl -v https://api.openai.com/v1/models/text-davinci-003 -H "Content-Type: application/json" -H "Authorization: Bearer YOUR_OPENAI_API_KEY"
/*
curl -v https://api.openai.com/v1/completions -H "Content-Type: application/json" 
-H "Authorization: Bearer YOUR_OPENAI_API_KEY" 
-d '{ "model": "text-davinci-003","prompt": "In Go, write a function that adds two numbers","max_tokens": 100,"temperature": 0}'
{"id":"cmpl-6jKczbooTGe3PrZ6gdaJnwpy4trWe","object":"text_completion","created":1676262073,"model":"text-davinci-003","choices":[{"text":"\n\nfunc addTwoNumbers(a int, b int) int {\n\treturn a + b\n}","index":0,"logprobs":null,"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":23,"total_tokens":33}}

*/
export async function onRequest(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    let question = url.searchParams.get('q')
    if (!question) {
        return new Response('Code not found in URL', { status: 400 })
    }
    console.log("REQUEST HEADERS=")
    request.headers.forEach((value, key) => {
        console.log(key, value)
    });
    try {
        if(question.length<513){
          const cacheHit = await env.CACHE.get(question) //KV CAN ONLY STORE A KEY OF 512 BYTES
          if (cacheHit!==null) {
            console.log("cacheHit=",cacheHit)
            return new Response(cacheHit)
          }
        }

    } catch (e) {
        console.error("error=", e)
        return new Response(`Login error ${e}`, { status: 500 })
    }
    console.log("API lookup question=", question)
    //const API_KEY = env.YOUR_API_KEY;
    const OPENAI_API_KEY="YOUR_OPENAI_API_KEY"
    const API_ENDPOINT = `https://api.openai.com/v1/completions`;
    const requestBody = {
      "model": "text-davinci-003",
      "prompt": question, //we assume this is already url encoded
      "max_tokens": 256,
      "temperature": 0.7,
      //"repetition_penalty": 1.0 // can go to infinity. 0 means not penalized at all for repitition
    };
    const init = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPENAI_API_KEY}`
      },
      body: JSON.stringify(requestBody)
    };
    const response = await fetch(API_ENDPOINT, init);
    const data = await response.json();
    env.CACHE.put(question, data.choices[0].text) //, { expirationTtl: 60 * 60 }) //expire in 1 hour
    return new Response(data.choices[0].text);
  }
