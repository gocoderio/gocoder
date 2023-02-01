export default {
    async fetch(request) { 
        console.log("REQUEST HEADERS=")
        request.headers.forEach((value, key) => {
            console.log(key, value)
        });  
        const requestUrl = new URL(request.url)
        const startingPosition=10 //past the first https://
        const firstSlashIndex = request.url.indexOf('/',startingPosition);
        // if a slash was found
        if (firstSlashIndex == -1) {
            return new Response("No target URL provided", {
                status: 400,
                statusText: "Bad Request"
            });
        }
        var targetUrl = request.url.substring(firstSlashIndex+1);
        targetUrl = targetUrl.replace(/(https:\/\/)|(https:\/)/, "");
        targetUrl = "https://"+targetUrl
        if (!targetUrl) {
            return new Response("No target URL provided", {       
                status: 400,
                statusText: "Bad Request"
            });
        }

//

        console.log("targetUrl=",targetUrl)
        console.log("requestUrl",request.url)
        console.log("firstSlashIndex=",firstSlashIndex)
        if (!targetUrl) {
            return new Response("No target URL provided", {
                status: 400,
                statusText: "Bad Request"
            })
        }
        const headers = new Headers(request.headers)
        let response
        if (request.method === "POST") {
            response = await fetch(targetUrl, {
                method: "POST",
                body: request.body,
                headers: {
                    'User-Agent': request.headers.get('User-Agent')
                },
            })
        } else {
            response = await fetch(targetUrl, {
                //headers: headers,
                headers: {
                    'User-Agent': request.headers.get('User-Agent')
                },      
            })
        }
        const responseHeaders = new Headers(response.headers)
        responseHeaders.set('Access-Control-Allow-Origin', '*')
        console.log("RESPONSE HEADERS=")
        response.headers.forEach((value, key) => {
            console.log(key, value)
        });
        console.log("----------------")
        return new Response(response.body, {
            headers: responseHeaders,
            status: response.status,
            statusText: response.statusText
        })
    }
}
