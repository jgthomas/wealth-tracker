function doGet() {
  return HtmlService.createHtmlOutputFromFile('Dashboard')
    .setTitle('Portfolio overview')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
