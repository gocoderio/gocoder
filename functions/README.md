This directory holds the server-side cloudflare pages functions.
The wrangler program looks for this /functions folder and uploads the scripts if finds in there to cloudflare.
It's all deployed by running:

./build.sh "some message"
wrangler pages deployment tail
