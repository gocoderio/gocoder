package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"net/mail"
	"net/url"
	"time"

	"github.com/labstack/echo/v5"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/mailer"
)

/* the files are built by running: npm run build, the files will normally go into build or dist folder*/

//go:embed all:www
var wwwDir embed.FS //the ./build (or ./dist) directory is saved into the go binary file here
var pb *pocketbase.PocketBase

func main() {
	pb = pocketbase.New()
	www, err := fs.Sub(wwwDir, "www") //dist or build
	if err != nil {
		log.Fatal(err)
	}
	pb.OnBeforeServe().Add(func(e *core.ServeEvent) error {
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodGet,
			Path:    "/dbtest",
			Handler: handleHello,
			Middlewares: []echo.MiddlewareFunc{
				apis.ActivityLogger(pb),
				//apis.RequireAdminAuth(),
			},
		})
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodGet,
			Path:    "/ai",
			Handler: handleAI,
			Middlewares: []echo.MiddlewareFunc{
				apis.ActivityLogger(pb),
				//apis.RequireAdminAuth(),
			},
		})
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodPost,
			Path:    "/create-payment-intent",
			Handler: handleStripe,
			Middlewares: []echo.MiddlewareFunc{
				apis.ActivityLogger(pb),
				//apis.RequireAdminAuth(),
			},
		})
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodGet,
			Path:    "/config",
			Handler: handleGetStripePubKey,
			Middlewares: []echo.MiddlewareFunc{
				apis.ActivityLogger(pb),
				//apis.RequireAdminAuth(),
			},
		})
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodPost,
			Path:    "/webhook",
			Handler: handleWebhook,
			Middlewares: []echo.MiddlewareFunc{
				apis.ActivityLogger(pb),
				//apis.RequireAdminAuth(),
			},
		})
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodPost,
			Path:    "/contact",
			Handler: handleContact,
			Middlewares: []echo.MiddlewareFunc{
				apis.ActivityLogger(pb),
				//apis.RequireAdminAuth(),
			},
		})
		e.Router.AddRoute(echo.Route{
			Method:  http.MethodGet,
			Path:    "/*",
			Handler: echo.WrapHandler(http.FileServer(http.FS(www))),
		})
		//indexFallback := false //if page is not found, serve index.html. Goot for SPA
		//e.Router.GET("/*", apis.StaticDirectoryHandler(appDir, indexFallback))

		return nil
	})

	if err := pb.Start(); err != nil {
		log.Fatal(err)
	}

}

// function to print hello world to the browser client
func handleHello(c echo.Context) error {
	db := pb.DB()
	email := "dougwatson@protonmail.com"
	q := db.NewQuery("UPDATE users SET payday=datetime(), plan='Pro' WHERE email='" + email + "'")

	result, err := q.Execute()
	if err != nil {
		return err
	}

	i, err := result.RowsAffected()
	if err != nil {
		return err
	}
	output := fmt.Sprintf("Rows affected: %d", i)
	return c.JSON(http.StatusOK, echo.Map{
		"message": output,
	})
}

func handleAI(c echo.Context) error {
	url, err := url.ParseRequestURI(c.Request().URL.String())
	if err != nil {
		return c.String(http.StatusBadRequest, "Error parsing URL")
	}

	question := url.Query().Get("q")
	if question == "" {
		return c.String(http.StatusBadRequest, "Code not found in URL")
	}

	fmt.Println("API lookup question=", question)

	OPENAI_API_KEY := "YOUR_OPENAI_API_KEY" //os.Getenv("KEY")
	API_ENDPOINT := "https://api.openai.com/v1/completions"
	requestBody, err := json.Marshal(map[string]interface{}{
		"model":       "text-davinci-003",
		"prompt":      question,
		"max_tokens":  256,
		"temperature": 0.7,
	})
	if err != nil {
		return c.String(http.StatusInternalServerError, "Error marshaling request body")
	}
	req, err := http.NewRequest(http.MethodPost, API_ENDPOINT, bytes.NewBuffer(requestBody))
	if err != nil {
		return c.String(http.StatusInternalServerError, "Error creating HTTP request")
	}

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", fmt.Sprintf("Bearer %s", OPENAI_API_KEY))

	client := http.DefaultClient
	resp, err := client.Do(req)
	if err != nil {
		return c.String(http.StatusInternalServerError, "Error making API request")
	}

	defer resp.Body.Close()

	var data map[string]interface{}
	err = json.NewDecoder(resp.Body).Decode(&data)
	if err != nil {
		return c.String(http.StatusInternalServerError, "Error decoding response body")
	}
	fmt.Printf("data=%+v\n", data)

	choice := data["choices"].([]interface{})[0].(map[string]interface{})
	return c.String(http.StatusOK, choice["text"].(string))
}

func handleContact(c echo.Context) error {
	request := c.Request()
	name := request.FormValue("name")
	fromEmail := request.FormValue("email")
	message := request.FormValue("message")

	date := time.Now()
	datestr := date.String()

	to := "damoxet427@cmeinbox.com"
	subject := "Support request from " + name + "at" + fromEmail
	body := "Email:" + fromEmail + " Message=" + message + " at " + datestr

	respContent := "Thank you"
	rstatus := http.StatusOK

	err := sendMail(pb, to, fromEmail, subject, body)
	if err != nil {
		respContent = "Error sending email"
		rstatus = http.StatusInternalServerError
	}

	return c.String(rstatus, respContent)
}

// SendRecordPasswordReset sends a password reset request email to the specified user.
func sendMail(app core.App, to, from, subject, body string) error {
	mailClient := app.NewMailClient()

	message := &mailer.Message{
		From: mail.Address{
			Name:    app.Settings().Meta.SenderName,
			Address: app.Settings().Meta.SenderAddress,
		},
		To:      []mail.Address{{Address: "doug@gocoder.io"}},
		Subject: subject,
		HTML:    body,
	}

	event := new(core.MailerRecordEvent)
	event.MailClient = mailClient
	event.Message = message

	sendErr := event.MailClient.Send(event.Message)

	if sendErr != nil {
		log.Println(sendErr)
	}

	return sendErr
}
