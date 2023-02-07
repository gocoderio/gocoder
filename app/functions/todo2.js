export async function onRequest(context) {
//  const key = 'make'
    try {
	        const {
          request, // same as existing Worker API
          env, // same as existing Worker API
          params, // if filename includes [id] or [[path]]
          waitUntil, // same as ctx.waitUntil in existing Worker API
          next, // used for middleware or to fetch assets
          data, // arbitrary space for passing data between middlewares
        } = context;
      const KV = context.env.ID;
	//let value = await <YOUR_BINDING>.get("KEY");
	KV.put("make from app","todo2")
      let value = await KV.get("make")
	return new Response(`value=${value}`, { status: 200 })
  } catch (e) {
    console.error("error=",e)
    return new Response('Error retrieving value', { status: 500 })
  }
}
