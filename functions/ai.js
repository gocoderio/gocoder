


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
            const cacheHit = await env.AI_CACHE.get(question)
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
    const API_ENDPOINT = `https://api.openai.com/v1/engines/davinci/completions`;
    const queryParams = {
      text: question,
      max_tokens: 10,
      temperature: 0.7,
      engine: 'davinci',
      prompt: 'text-davinci-003',
    };
    const fetchUrl = `${API_ENDPOINT}?${new URLSearchParams(queryParams)}`;
  
    const init = {
      headers: {
        Authorization: `Bearer ${API_KEY}`
      }
    };
  
    const response = await fetch(url, init);
    const data2 = await response.json();
    return new Response(data2.choices[0].text);
  }
