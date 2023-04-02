# gocoder quickstart
## mermaid

```mermaid
graph TD;
A[main] --> B["make(chan int, 10)"]
B --> C["fibonacci(cap(c), c)"]
C --> D{"for i := range c"}
D --> E["fmt.Println(i)"]
E --> D
D --> F
```

# to run on localhost:
# listening on http://localhost:80 
go run main.go

# to test the real site:
Brave and Opera work best since they support IPFS natively 

https://gocoder.x or just gocoder.x

otherwise you can access from the IPNS address

ipns://k51qzi5uqu5dhu32bhm1fmhvow658v5rp7sgoptq99v3zbntyob94mkuqdfyeb/


For all other browsers it requires an HTTP-to-IPFS proxy (this is already up and running with cloudflare for GoCoder.io).
The .io address will read the IPFS content and proxy it to the browser.

https://gocoder.io


# pull requests welcome, please send feature requests or bug reports to https://github.com/dougwatson/gocoder