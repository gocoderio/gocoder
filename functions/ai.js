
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
        let question = url.searchParams.get('question')
        if (!question) {
            return new Response('Code not found in URL', { status: 400 })
        }
        console.log("REQUEST HEADERS=")
        request.headers.forEach((value, key) => {
            console.log(key, value)
        });
        try {
            const cacheHit = await env.CACHE.get(question)
            if (cacheHit!==null) {
                console.log("cacheHit=",cacheHit)
                return new Response(cacheHit)
            }

        } catch (e) {
            console.error("error=", e)
            return new Response(`Login error ${e}`, { status: 500 })
        }
        console.log("API lookup question=", question)
    //const API_KEY = env.YOUR_API_KEY;
    const API_KEY="YOUR_OPENAI_API_KEY"
    const API_ENDPOINT = `https://api.openai.com/v1/completions`;
    const queryParams = {
      "model": "text-davinci-003",
      "prompt": "In Go,write a function that adds two numbers",
      "max_tokens": 100,
      "temperature": 0,
      "text": 'Short text prompt',
      "engine": 'davinci',
      //prompt: 'text-davinci-003',
  
    };
    console.log("00")
    const params = new URLSearchParams(queryParams);
    console.log("01 params=",params)
//    const fetchUrl = `${API_ENDPOINT}?${params}`;
    const fetchUrl = `${API_ENDPOINT}`;
    console.log("11")
  
    const init = {
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${API_KEY}`
      }
    };
    //Content-Type: application/json
   console.log("22")
    const response = await fetch(fetchUrl, init);
    //console.log("33 respone=",response)

    const data = await response.json();
    console.log("44 data=",data)

    env.CACHE.put(question, data.choices[0].text) //, { expirationTtl: 60 * 60 })
    console.log("55")

    return new Response(data.choices[0].text);
  }
