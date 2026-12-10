#pragma once
#include "CoreMinimal.h"
#include "Blueprint/UserWidget.h"
#include "REStartupMenuWidget.generated.h"

DECLARE_DELEGATE_OneParam(FRETemplateSelectedDelegate, const FString& /*TemplateName*/);

UCLASS()
class REALITYENGINE_API UREStartupMenuWidget : public UUserWidget
{
    GENERATED_BODY()
public:
    FRETemplateSelectedDelegate OnEnterWorld;
protected:
    virtual TSharedRef<SWidget> RebuildWidget() override;
private:
    FReply SelectTemplate(FString TemplateName);
};
