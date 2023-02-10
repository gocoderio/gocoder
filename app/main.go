package main

import (
	"flag"
	"io/ioutil"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
)

var port = flag.String("port", "80", "port to listen on")

func main() {
	//https://groups.google.com/g/golang-nuts/c/Upzqsbu2zbo
	//Just set headers in your ServerHTTP before or after you call its ServeHTTP(rw, r)
	flag.Parse()
	println("listening on port",*port)
	http.HandleFunc("/index.html", func(w http.ResponseWriter, r *http.Request) {

		str := ""
		links := ""
		dirname := "code"
		f, err := os.Open(dirname)
		if err != nil {
			log.Fatal(err)
		}
		files, err := f.Readdir(-1)
		f.Close()
		if err != nil {
			log.Fatal(err)
		}

		for index, file := range files {
			strIndex := strconv.Itoa(index)
			println(file.Name())
			data, err := ioutil.ReadFile(dirname + "/" + file.Name())
			if err != nil {
				log.Fatal(err)
			}
			tag := "<div id='problem" + strIndex + "' style='display:none;'>"
			basename := strings.TrimSuffix(file.Name(), ".go")
			link := "<a style='color:blue;font-size:9px;text-decoration: underline;' onclick=editor.setValue($('#problem" + strIndex + "').text())>" + basename + "</a>&nbsp;&nbsp;\n"
			str = str + tag + string(data) + "</div>\n"
			links = links + link
		}
		//		fmt.Println("output=%v\n\n", str)
		html, err := ioutil.ReadFile("index.html")
		if err != nil {
			log.Fatal(err)
		}
		//		println(string(html))
		output := strings.Replace(string(html), "<b>REPLACE_QUESTIONS_WITH_CODE</b>", str, 1)
		output = strings.Replace(output, "<b>REPLACE_LINKS_WITH_CODE</b>", links, 1)
		w.Write([]byte(output))

	})

	//http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {			http.FileServer(http.Dir("."))
	http.Handle("/", http.FileServer(http.Dir(".")))
	log.Fatal(http.ListenAndServe(":"+*port, nil))
}
