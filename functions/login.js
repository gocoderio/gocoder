export async function onRequest(context) {
    const { request, env } = context
  //async fetch(request) { 
    const url = new URL(request.url)
    if (url.pathname === '/login') {
      let code = url.searchParams.get('code')
      if (!code) {
        return new Response('Code not found in URL', { status: 400 })
      }
      console.log("REQUEST HEADERS=")
      request.headers.forEach((value, key) => {
          console.log(key, value)
      });

//      try {
	const value1 =  await env.ID.list()
	console.log("list1=",value1)
  //      var id=code //later we will xor it or something, but for now it is the userid
	const user = await env.ID.get(code) //id to username lookup table
	console.log("user=",user)
        
	const userData =  await env.LOGIN.get(user) //this is json
	const proData =  await env.PRO.get(user)
	var data=JSON.stringify(userData)
	console.log("userData1!",data)
	console.log("userData2!",userData)
	console.log("proData!",proData)
        //let cookie = `user=${JSON.stringify(userData)}; Max-Age=3600; Path=/`
  let jdata=JSON.parse(userData)
  let id=jdata.id
  let login=jdata.login

  
  let obj = {login: login, id: id, level: "free"};
  if (proData){
    obj = {login: login, id: id, level: "pro"};
  }
  
  let cookieString = JSON.stringify(obj)+"; Path=/;";

  console.log("cookieString=",cookieString)
  // login page must never cache
  return new Response('', {
    status: 301,
    headers: {
      'Set-Cookie': 'user='+cookieString,
      'Location': '/',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Expires': '0',
      'Pragma': 'no-cache'
    }
  })
    
  //    } catch (e) {
    //    console.error("error=",e)
      //  return new Response(`Login error ${e}`, { status: 500 })
     // }

    }
  
}
